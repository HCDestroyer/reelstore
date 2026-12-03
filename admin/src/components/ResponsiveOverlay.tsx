import type { ReactNode } from "react";
import { Drawer, Modal, type UseOverlayStateReturn } from "@heroui/react";
import { useBackToClose } from "../hooks/useBackToClose";
import { useKeyboardInset } from "../hooks/useKeyboardInset";
import { DESKTOP_QUERY, useMediaQuery } from "../hooks/useMediaQuery";

interface ResponsiveOverlayProps {
  state: UseOverlayStateReturn;
  title: string;
  footer: ReactNode;
  children: ReactNode;
  size?: "md" | "lg";
}

/** Modal on desktop, bottom Drawer on mobile. */
export function ResponsiveOverlay({ state, title, footer, children, size = "md" }: ResponsiveOverlayProps) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  // Back closes it (on a phone Back used to leave the page), and a bottom sheet keeps clear of the keyboard.
  useBackToClose(state.isOpen, state.close);
  useKeyboardInset(state.isOpen && !desktop);
  if (desktop) {
    return (
      <Modal state={state}>
        <Modal.Backdrop>
          <Modal.Container size={size} scroll="inside">
            <Modal.Dialog>
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>{title}</Modal.Heading>
              </Modal.Header>
              <Modal.Body>{children}</Modal.Body>
              <Modal.Footer>{footer}</Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    );
  }
  return (
    <Drawer state={state}>
      <Drawer.Backdrop>
        <Drawer.Content placement="bottom" className="bottom-[var(--rs-kb,0px)]">
          <Drawer.Dialog className="max-h-[calc(var(--rs-vvh,100dvh)-1rem)]">
            <Drawer.Handle />
            <Drawer.Header>
              <Drawer.Heading>{title}</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body>{children}</Drawer.Body>
            <Drawer.Footer>{footer}</Drawer.Footer>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}
