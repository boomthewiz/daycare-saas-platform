import Image from "next/image"
import styles from "./WorkspaceChrome.module.css"

export default function WorkspaceWordmark() {
  return (
    <span className={styles.wordmark}>
      <Image src="/rejoyce-transparent-lockup.png" width={2169} height={725} alt="ReJoyce" sizes="(max-width: 639px) 151px, 205px" />
    </span>
  )
}
