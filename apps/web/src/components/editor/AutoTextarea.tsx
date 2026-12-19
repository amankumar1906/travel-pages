"use client";

import { useLayoutEffect, useRef } from "react";

type Props = Omit<React.ComponentProps<"textarea">, "value"> & { value: string };

/** A textarea that grows with its text, so nothing hides behind a scrollbar. */
export function AutoTextarea({ value, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const fit = () => {
      const borders = element.offsetHeight - element.clientHeight;
      element.style.height = "auto";
      element.style.height = `${element.scrollHeight + borders}px`;
    };
    fit();

    // Text wraps differently when the width changes, for example on rotation.
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      fit();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [value]);

  return <textarea ref={ref} value={value} {...rest} />;
}
