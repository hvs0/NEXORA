import { Alert } from '@/components/ui/alert';

/** Stated wherever the UI could otherwise imply that the browser controls local hardware. */
export function LocalTransferNotice() {
  return (
    <Alert title="This is a cloud management page, not a device controller.">
      Browsers cannot access Bluetooth, your local network or your filesystem. Pairing and file transfer between your phone
      and computer happen in the NEXORA desktop and Android apps. This page shows the state those apps report to the cloud.
    </Alert>
  );
}
