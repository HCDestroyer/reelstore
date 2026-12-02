// Android 7 ships a WebView based on Chrome 74 that is often never updated. The libraries the app uses call a few newer
// functions without checking for them (a missing one stops the whole app at start), so the few that matter are filled in.
// Each is installed only when the WebView lacks it.

export function installPolyfills(): void {
  if (!Object.hasOwn) {
    Object.defineProperty(Object, "hasOwn", {
      value: (target: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(target, key),
      configurable: true,
      writable: true,
    });
  }
  if (!String.prototype.replaceAll) {
    Object.defineProperty(String.prototype, "replaceAll", {
      value(this: string, search: string | RegExp, replacement: string | ((...args: string[]) => string)) {
        if (search instanceof RegExp) {
          if (!search.global) throw new TypeError("replaceAll must be called with a global RegExp");
          return this.replace(search, replacement as string);
        }
        return this.split(String(search)).join(typeof replacement === "function" ? (replacement as (m: string) => string)(String(search)) : String(replacement));
      },
      configurable: true,
      writable: true,
    });
  }
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, "at", {
      value(this: unknown[], index: number) {
        const i = Math.trunc(index) || 0;
        return this[i < 0 ? this.length + i : i];
      },
      configurable: true,
      writable: true,
    });
  }
  if (typeof Promise.allSettled !== "function") {
    Promise.allSettled = ((items: Iterable<unknown>) =>
      Promise.all(
        Array.from(items, (item) =>
          Promise.resolve(item).then(
            (value) => ({ status: "fulfilled", value }),
            (reason) => ({ status: "rejected", reason }),
          ),
        ),
      )) as typeof Promise.allSettled;
  }
  // Blob.arrayBuffer / text arrived in Chrome 76: the integrity check of every download reads the file with them.
  if (typeof Blob !== "undefined" && !Blob.prototype.arrayBuffer) {
    Object.defineProperty(Blob.prototype, "arrayBuffer", {
      value(this: Blob) {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(this);
        });
      },
      configurable: true,
      writable: true,
    });
  }
  if (typeof Blob !== "undefined" && !Blob.prototype.text) {
    Object.defineProperty(Blob.prototype, "text", {
      value(this: Blob) {
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsText(this);
        });
      },
      configurable: true,
      writable: true,
    });
  }
  if (typeof AbortSignal !== "undefined" && !AbortSignal.timeout) {
    AbortSignal.timeout = (ms: number) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
      return controller.signal;
    };
  }
}
