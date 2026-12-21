import "@fontsource-variable/dm-sans";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource/caveat/latin-500.css";
import "./app/globals.css";
import { lazy, Suspense, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation, useParams } from "react-router";
import Home from "./app/Home";
import { EditorLoading } from "./components/editor/EditorFrame";

const Example = lazy(() => import("./app/example/KyotoExample"));
const Operations = lazy(() => import("./app/ops/Operations"));
const TripPage = lazy(() => import("./components/editor/TripPage"));

function Itinerary() {
  const { id } = useParams();
  return id && <TripPage key={id} id={id} />;
}

const homeTitle = document.title;

function Pages() {
  const { pathname, hash } = useLocation();

  useLayoutEffect(() => {
    document.title = pathname === "/" ? homeTitle
      : pathname === "/ops" ? "Operations · Travel Pages"
      : pathname === "/example" ? "Four days in Kyoto · Travel Pages"
      : "Itinerary · Travel Pages";
  }, [pathname]);

  // Wait for the route to mount so postcard links can scroll to a specific day.
  useLayoutEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    else window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash]);

  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/example" element={<Example />} />
      <Route path="/i/:id" element={<Itinerary />} />
      <Route path="/ops" element={<Operations />} />
    </Routes>
  );
}

function App() {
  const { pathname } = useLocation();
  // A new URL must never leave the previous itinerary editable while its replacement loads.
  return <Suspense key={pathname} fallback={<EditorLoading />}><Pages /></Suspense>;
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter><App /></BrowserRouter>,
);
