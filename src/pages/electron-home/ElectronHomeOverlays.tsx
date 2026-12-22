import type { ComponentProps } from 'react';
import { AlertCircle } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

import { ElectronHomeDialogs } from './ElectronHomeDialogs';
import { WorkbenchPicker, type WorkbenchPickerProps } from './WorkbenchPicker';
import { useOverlay, useOverlayControls } from './WorkbenchOverlaysContext';

export type ElectronHomeOverlaysProps = {
  picker: WorkbenchPickerProps;
  dialogs: ComponentProps<typeof ElectronHomeDialogs>;
};

export function ElectronHomeOverlays({
  picker,
  dialogs,
}: ElectronHomeOverlaysProps) {
  const { set, close } = useOverlayControls();
  const disconnectDialogOpen = useOverlay((overlays) => overlays.disconnectHackmd);

  const handleConfirmDisconnect = () => {
    dialogs.onDisconnectHackmd();
    close('disconnectHackmd');
  };

  return (
    <>
      <WorkbenchPicker {...picker} />
      <ElectronHomeDialogs {...dialogs} />
      <AlertDialog open={disconnectDialogOpen} onOpenChange={(open) => set('disconnectHackmd', open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect HackMD?</AlertDialogTitle>
            <AlertDialogDescription>
              Removes the saved token. Your notes and vault files stay unchanged.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDisconnect}
              variant="destructive-solid"
            >
              <AlertCircle aria-hidden="true" className="h-4 w-4" />
              Disconnect HackMD
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
