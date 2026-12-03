import { useBackToClose } from "../hooks/useBackToClose";
import { useMemo } from "react";
import { AlertDialog, Button, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { t } from "../i18n/es";

/**
 * Wraps an editor's overlay state so closing it (the X, Escape, a tap outside or Cancel) asks first when there are unsaved
 * changes. Give the returned `state` to the overlay and render `dialog` next to it. A save closes with `state.close` of the
 * original state, which is not guarded.
 */
export function useUnsavedGuard(state: UseOverlayStateReturn, dirty: boolean) {
  const ask = useOverlayState();
  useBackToClose(ask.isOpen, ask.close);
  const guarded = useMemo<UseOverlayStateReturn>(
    () => ({
      ...state,
      close: () => (dirty ? ask.open() : state.close()),
      setOpen: (open: boolean) => {
        if (open) state.setOpen(true);
        else if (dirty) ask.open();
        else state.setOpen(false);
      },
    }),
    [state, dirty, ask],
  );
  const dialog = (
    <AlertDialog isOpen={ask.isOpen} onOpenChange={ask.setOpen}>
      <AlertDialog.Backdrop>
        <AlertDialog.Container>
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{t.common.unsavedTitle}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{t.common.unsavedBody}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="tertiary" onPress={ask.close}>{t.common.keepEditing}</Button>
              <Button
                variant="danger-soft"
                onPress={() => {
                  ask.close();
                  state.close();
                }}
              >
                {t.common.discardChanges}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
  return { state: guarded, dialog };
}
