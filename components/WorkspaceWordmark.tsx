import Image from "next/image"
import styles from "./WorkspaceChrome.module.css"

export default function WorkspaceWordmark() {
  return (
    <span className={styles.wordmark}>
      <Image src="/rejoyce-wordmark.png" width={2000} height={2000} alt="ReJoyce" unoptimized />
    </span>
  )
}
