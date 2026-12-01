import { useEffect, useState } from "react";

export function BusyBar() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let pending = 0;
    let timer = 0;
    const orig = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const input = args[0];
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const watch = !/\.(js|css|png|svg|woff2?)(\?|$)/.test(url) && !url.includes("/@fs/") && !url.includes("/node_modules/");
      if (watch) {
        pending += 1;
        if (!timer) timer = window.setTimeout(() => setVisible(true), 450);
      }
      try {
        return await orig(...args);
      } finally {
        if (watch) {
          pending = Math.max(0, pending - 1);
          if (pending === 0) {
            window.clearTimeout(timer);
            timer = 0;
            setVisible(false);
          }
        }
      }
    };
    return () => {
      window.fetch = orig;
      window.clearTimeout(timer);
    };
  }, []);
  if (!visible) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-50 bg-accent px-4 py-2 text-center text-sm font-medium text-accent-fg" role="status">
      Запрос выполняется…
    </div>
  );
}

