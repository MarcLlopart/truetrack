"use client";

import { useState } from "react";

import styles from "./story.module.css";

/**
 * Saving the image comes first: it keeps the date, sources and finding after the
 * live page has moved on. The link always opens the latest story (stories are not
 * archived), so it is labelled that way. Uses the system share sheet where the
 * browser has one, else copies the link.
 */
export function ShareButtons({ path, text, imagePath, date }: { path: string; text: string; imagePath: string; date: string }) {
  const [copied, setCopied] = useState(false);

  const url = () => new URL(path, window.location.origin).toString();

  async function share() {
    const link = url();
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "truetrack · Latest daily story", text, url: link });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    await copy();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", url());
    }
  }

  function post() {
    const intent = new URL("https://x.com/intent/post");
    intent.searchParams.set("text", text);
    intent.searchParams.set("url", url());
    window.open(intent.toString(), "_blank", "noopener,noreferrer");
  }

  return (
    <div className={styles.share}>
      <a className="btn btn-primary btn-sm" href={imagePath} download={`truetrack-story-${date}.png`}>
        Save image
      </a>
      <button type="button" className="btn btn-secondary btn-sm" onClick={share}>
        Share latest story
      </button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={post}>
        Post on X
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={copy} aria-live="polite">
        {copied ? "Link copied" : "Copy latest story link"}
      </button>
    </div>
  );
}
