import { GenIcon } from "react-icons/lib";

// WIRE's own mark drawn as a screen glyph: the rounded square and its path rising to the
// top-right corner, on Lucide's 24-unit grid so it takes the shared stroke and size.
export function WireMark(props) {
    return GenIcon({ tag: "svg", attr: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" },
        child: [
            { tag: "path", attr: { d: "M12.3 21.6h4.9a4.8 4.8 0 0 0 4.8-4.8V6.8A4.8 4.8 0 0 0 17.2 2H6.8A4.8 4.8 0 0 0 2 6.8v10a4.8 4.8 0 0 0 4.8 4.8h2.1" }, child: [] },
            { tag: "path", attr: { d: "M10.6 21.6v-3.1c0-1.4-2.1-2.2-2.1-4.5 0-2.6 1.4-3.5 3.3-4.4 2.4-1.1 5-2.5 6.6-4" }, child: [] },
        ] })(props);
}
