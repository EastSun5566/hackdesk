"""A stand-in for a Linux panel's tray, for linux-tray.spec.ts.

KDE Plasma, the GNOME AppIndicator extension, Xfce, Cinnamon and others show tray icons through
StatusNotifierItem: an app registers its item with org.kde.StatusNotifierWatcher on the session
bus, and the panel reads the item's icon and dbusmenu from it. This script owns that watcher name,
prints what each registered item offers as one JSON line, and acts on the item like a panel when it
reads a command on stdin:

  activate          a left click (StatusNotifierItem.Activate)
  menu              prints what the menu has now
  click <label>     choosing the menu item with that label (dbusmenu Event "clicked")
  open-notification a click on the last desktop notification (its "default" action)

Panels also show the desktop's notifications, so it owns org.freedesktop.Notifications too and
prints each notification an app sends.

Needs python3-dbus and python3-gi; run it inside its own D-Bus session (dbus-run-session).
"""
import json
import sys

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

ITEM = 'org.kde.StatusNotifierItem'
WATCHER = 'org.kde.StatusNotifierWatcher'
MENU = 'com.canonical.dbusmenu'
NOTIFICATIONS = 'org.freedesktop.Notifications'

DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
items = []


def emit(event, **fields):
    print(json.dumps({'event': event, **fields}), flush=True)


def menu_entries(service, menu_path):
    menu = bus.get_object(service, menu_path)
    _revision, layout = menu.GetLayout(0, -1, dbus.Array([], 's'), dbus_interface=MENU)
    return [
        {'id': int(child[0]), 'label': str(child[1].get('label', '')), 'type': str(child[1].get('type', 'standard'))}
        for child in layout[2]
    ]


def describe(service, path):
    props = bus.get_object(service, path).GetAll(ITEM, dbus_interface='org.freedesktop.DBus.Properties')
    return {
        'service': service,
        'path': path,
        'iconSizes': [[int(width), int(height)] for (width, height, _data) in props.get('IconPixmap', [])],
        'iconName': str(props.get('IconName', '')),
        'itemIsMenu': bool(props.get('ItemIsMenu', False)),
        'status': str(props.get('Status', '')),
        'menu': [entry['label'] or entry['type'] for entry in menu_entries(service, str(props['Menu']))],
        'menuPath': str(props['Menu']),
    }


class Watcher(dbus.service.Object):
    def __init__(self):
        # Fail rather than wait in the queue if another watcher, such as one left by an earlier run,
        # holds the name: the app would register with that one instead.
        name = dbus.service.BusName(WATCHER, bus, replace_existing=True, do_not_queue=True)
        super().__init__(name, '/StatusNotifierWatcher')

    @dbus.service.method(WATCHER, in_signature='s', sender_keyword='sender')
    def RegisterStatusNotifierItem(self, service, sender=None):
        # The specification has an item send its bus name, and the item is then at the standard path;
        # Electron does that, with a name such as org.freedesktop.StatusNotifierItem-779-1. Some
        # items send only their object path instead, and are on the sender's connection.
        if service.startswith('/'):
            service, path = sender, service
        else:
            path = '/StatusNotifierItem'
        # Answer the registration first; the app serves the item's properties after it returns.
        GLib.idle_add(self._read, service, path)

    def _read(self, service, path):
        item = describe(service, path)
        items.append(item)
        emit('registered', **item)
        return False

    @dbus.service.method(WATCHER, in_signature='s')
    def RegisterStatusNotifierHost(self, service):
        pass

    @dbus.service.method('org.freedesktop.DBus.Properties', in_signature='ss', out_signature='v')
    def Get(self, interface, name):
        return self.GetAll(interface)[name]

    @dbus.service.method('org.freedesktop.DBus.Properties', in_signature='s', out_signature='a{sv}')
    def GetAll(self, interface):
        return {
            'IsStatusNotifierHostRegistered': True,
            'ProtocolVersion': dbus.Int32(0),
            'RegisteredStatusNotifierItems': dbus.Array([f"{item['service']}{item['path']}" for item in items], 's'),
        }

    @dbus.service.signal(WATCHER, signature='')
    def StatusNotifierHostRegistered(self):
        pass


class Notifications(dbus.service.Object):
    def __init__(self):
        name = dbus.service.BusName(NOTIFICATIONS, bus, replace_existing=True, do_not_queue=True)
        super().__init__(name, '/org/freedesktop/Notifications')
        self.last_id = 0

    @dbus.service.method(NOTIFICATIONS, out_signature='as')
    def GetCapabilities(self):
        return ['actions', 'body']

    @dbus.service.method(NOTIFICATIONS, out_signature='ssss')
    def GetServerInformation(self):
        return ('status-notifier-host', 'hackdesk-e2e', '1.0', '1.2')

    @dbus.service.method(NOTIFICATIONS, in_signature='susssasa{sv}i', out_signature='u')
    def Notify(self, app_name, replaces_id, _icon, summary, body, actions, _hints, _timeout):
        self.last_id += 1
        emit('notified', appName=str(app_name), summary=str(summary), body=str(body),
             actions=[str(action) for action in actions[0::2]])
        return dbus.UInt32(self.last_id)

    @dbus.service.method(NOTIFICATIONS, in_signature='u')
    def CloseNotification(self, notification_id):
        self.NotificationClosed(notification_id, dbus.UInt32(3))

    @dbus.service.signal(NOTIFICATIONS, signature='us')
    def ActionInvoked(self, notification_id, action_key):
        pass

    @dbus.service.signal(NOTIFICATIONS, signature='uu')
    def NotificationClosed(self, notification_id, reason):
        pass


def on_command(source, _condition):
    line = source.readline()
    if not line:
        GLib.idle_add(loop.quit)
        return False
    command, _, argument = line.strip().partition(' ')
    try:
        if command == 'open-notification':
            notifications.ActionInvoked(dbus.UInt32(notifications.last_id), 'default')
            emit('done', command=command, argument=argument)
            return True
        item = items[-1]
        if command == 'menu':
            entries = menu_entries(item['service'], item['menuPath'])
            emit('menu', menu=[entry['label'] or entry['type'] for entry in entries])
            return True
        if command == 'activate':
            bus.get_object(item['service'], item['path']).Activate(0, 0, dbus_interface=ITEM)
        elif command == 'click':
            entry = next(e for e in menu_entries(item['service'], item['menuPath']) if e['label'] == argument)
            bus.get_object(item['service'], item['menuPath']).Event(
                entry['id'], 'clicked', dbus.String('', variant_level=1), dbus.UInt32(0), dbus_interface=MENU)
        else:
            raise ValueError(f'unknown command: {command}')
        emit('done', command=command, argument=argument)
    except Exception as error:  # Reported to the spec, which fails with it.
        emit('error', command=command, message=str(error))
    return True


watcher = Watcher()
notifications = Notifications()
watcher.StatusNotifierHostRegistered()
GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, on_command)
loop = GLib.MainLoop()
emit('ready')
loop.run()
