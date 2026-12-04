import { render } from "preact";
import "../styles/base.css";
import "../styles/gallery.css";
import { App } from "./App";

render(<App />, document.getElementById("app")!);
