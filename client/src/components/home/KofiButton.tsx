import { useEffect, useState } from "react";

declare global {
  interface Window {
    kofiwidget2: {
      init: (text: string, color: string, id: string) => void;
      getHTML: () => string;
    };
  }
}

export function KofiButton() {
  const [markup, setMarkup] = useState("");

  useEffect(() => {
    const script = document.createElement("script");
    script.src = "https://storage.ko-fi.com/cdn/widget/Widget_2.js";
    script.async = true;
    script.onload = () => {
      window.kofiwidget2.init("Support me on Ko-fi", "#ff7a14", "P5G82BHOFO");
      // draw() writes to the document; getHTML() renders the same widget inside React.
      setMarkup(window.kofiwidget2.getHTML());
    };
    document.head.appendChild(script);

    return () => {
      script.onload = null;
      script.remove();
    };
  }, []);

  if (markup) {
    return <div className="kofi-support h-[30px]" dangerouslySetInnerHTML={{ __html: markup }} />;
  }

  return (
    <a
      href="https://ko-fi.com/P5G82BHOFO"
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-[30px] items-center whitespace-nowrap rounded-lg bg-[#ff7a14] px-3 text-sm font-bold text-[#1c1c1e] hover:opacity-90"
    >
      Support me on Ko-fi
    </a>
  );
}
