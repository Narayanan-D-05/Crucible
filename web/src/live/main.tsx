import { createRoot } from "react-dom/client";
import "@fontsource-variable/bricolage-grotesque/wdth.css";
import "@fontsource-variable/source-serif-4";
import "@fontsource/jetbrains-mono/500.css";
import "../styles.css";
import "./live.css";
import LiveApp from "./LiveApp";

createRoot(document.getElementById("root")!).render(<LiveApp />);
