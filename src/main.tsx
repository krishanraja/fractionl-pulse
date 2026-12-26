import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import "./pulse-look.css";
import { captureFirstTouch, emitEvent } from "@/lib/attribution";

// Capture first-touch attribution (UTM, referrer, landing path) and record the
// landing. Both no-op safely until the OS warehouse ingest is wired.
captureFirstTouch();
void emitEvent("landed");

createRoot(document.getElementById("root")!).render(<App />);
