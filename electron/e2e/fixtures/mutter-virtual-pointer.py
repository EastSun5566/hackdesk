"""Gives a headless mutter session a mouse, as a desktop has, and holds it until killed.

Headless mutter starts with no input devices, so its Wayland seat has no pointer and Chromium
reports `(hover: none)` and `(pointer: none)`: CSS hover styles never apply, unlike on a desktop
with a mouse. A RemoteDesktop session (the API GNOME Remote Desktop uses) adds a virtual pointer,
which joins the seat once it first moves. mutter ends the session when its caller leaves the bus,
so this process stays until it is killed. Prints "ready" once the pointer is on the seat.
"""
import time

from gi.repository import Gio, GLib

NAME = 'org.gnome.Mutter.RemoteDesktop'

bus = Gio.bus_get_sync(Gio.BusType.SESSION)


def call(path, interface, method, args=None, reply=None):
    return bus.call_sync(NAME, path, interface, method, args, reply, Gio.DBusCallFlags.NONE, -1, None)


def mutter_is_on_the_bus():
    reply = bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner',
                          GLib.Variant('(s)', (NAME,)), GLib.VariantType('(b)'), Gio.DBusCallFlags.NONE, -1, None)
    return reply.unpack()[0]


# mutter's Wayland socket can be there before its D-Bus name. The caller stops this script if it waits too long.
while not mutter_is_on_the_bus():
    time.sleep(0.05)

session_path = call('/org/gnome/Mutter/RemoteDesktop', NAME, 'CreateSession', None, GLib.VariantType('(o)')).unpack()[0]
session = f'{NAME}.Session'
call(session_path, session, 'Start')
call(session_path, session, 'NotifyPointerMotionRelative', GLib.Variant('(dd)', (1.0, 1.0)))
print('ready', flush=True)
GLib.MainLoop().run()
