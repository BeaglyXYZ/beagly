import type { ReactNode } from "react";
import styles from "./phone-frame.module.css";
import { PhoneZoom } from "./phone-zoom";
import { StatusBar } from "./status-bar";

/**
 * On a wide screen the game sits inside a phone (titanium edge, side buttons, island, status bar),
 * so it always reads as the mobile app it is. On a real phone the frame steps aside and the app
 * fills the screen.
 *
 * The screen has a transform, so `position: fixed` children (the tab bar, sheets) pin to the
 * phone, not the browser window. Scrolling happens one level down, in `.scroll`, so those
 * children stay put while content moves.
 */
export function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div className={styles.stage}>
      <PhoneZoom className={styles.device}>
        <span className={`${styles.key} ${styles.action}`} aria-hidden />
        <span className={`${styles.key} ${styles.volUp}`} aria-hidden />
        <span className={`${styles.key} ${styles.volDown}`} aria-hidden />
        <span className={`${styles.key} ${styles.power}`} aria-hidden />
        <div className={styles.screen} data-app-screen>
          <StatusBar className={styles.status} />
          <div className={styles.scroll}>{children}</div>
          <span className={styles.island} aria-hidden />
          <span className={styles.home} aria-hidden />
        </div>
      </PhoneZoom>
    </div>
  );
}
