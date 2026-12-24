import bwipjs from "bwip-js/node";

export const Barcode = ({ text }: { text: string }) => (
  <div className="barcode" role="img" aria-label={`Barcode ${text}`} dangerouslySetInnerHTML={{ __html: bwipjs.toSVG({ bcid: "code128", text, height: 18, scale: 3, includetext: false }) }} />
);
