import DefaultTheme from "vitepress/theme";
import { useData } from "vitepress";
import { h } from "vue";
import logo from "../../../assets/logo.svg";
import day from "../../../assets/readme/hero-light.svg";
import night from "../../../assets/readme/hero-dark.svg";
import "./press.css";

export default {
  extends: DefaultTheme,
  Layout() {
    const { page } = useData();
    return h(DefaultTheme.Layout, null, {
      "nav-bar-title-before": () => h("img", { src: logo, alt: "", class: "imprint" }),
      "doc-before": () => page.value.filePath === "README.md" && [
        h("img", { src: day, alt: "", class: "cover light-only" }),
        h("img", { src: night, alt: "", class: "cover dark-only" })
      ]
    });
  }
};
