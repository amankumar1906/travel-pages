import { CreateForm } from "@/components/CreateForm";
import { OpenForm } from "@/components/OpenForm";
import { Wordmark } from "@/components/Wordmark";
import styles from "./page.module.css";

export default function Home() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Wordmark as="heading" />
      </header>
      <main className={styles.panels}>
        <CreateForm />
        <OpenForm />
      </main>
    </div>
  );
}
