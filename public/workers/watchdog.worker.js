// Deadline timers that keep firing when the page's own timers cannot.
// Chromium throttles window timers in a hidden/background tab (after five
// minutes hidden, callbacks run at most once a minute), which is how an
// erase run could once outlive every deadline it had armed — QA measured
// ~275 s on a large photo with nothing on screen. Timers inside a dedicated
// worker are not subject to that throttling, so the erase loop arms its
// load/run deadlines here; the "fire" message itself is never throttled.
const timers = new Map();
self.onmessage = function (event) {
  const msg = event.data || {};
  if (msg.type === "arm" && msg.id) {
    const prev = timers.get(msg.id);
    if (prev) clearTimeout(prev);
    timers.set(
      msg.id,
      setTimeout(function () {
        timers.delete(msg.id);
        self.postMessage({ type: "fire", id: msg.id });
      }, Math.max(1, Number(msg.ms) || 0)),
    );
  } else if (msg.type === "clear" && msg.id) {
    const prev = timers.get(msg.id);
    if (prev) clearTimeout(prev);
    timers.delete(msg.id);
  }
};
