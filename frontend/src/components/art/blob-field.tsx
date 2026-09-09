/**
 * The page's atmosphere: a few enormous, very slow, very blurred colour blobs
 * plus a paper-cut horizon. Purely decorative, so it stays out of the a11y tree.
 */
export function BlobField() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="blob-1 animate-drift absolute -top-[18vh] -left-[12vw] size-[58vw] bg-peach/40 blur-[90px] dark:bg-peach/30" />
      <div
        className="blob-2 animate-drift absolute -right-[14vw] top-[6vh] size-[52vw] bg-lavender/35 blur-[100px] dark:bg-lavender/26"
        style={{ animationDelay: '-9s' }}
      />
      <div
        className="blob-3 animate-drift absolute bottom-[-16vh] left-[22vw] size-[48vw] bg-sage/35 blur-[95px] dark:bg-sage/26"
        style={{ animationDelay: '-17s' }}
      />
      <div
        className="blob-1 animate-drift absolute bottom-[4vh] right-[8vw] size-[30vw] bg-sky/30 blur-[80px] dark:bg-sky/22"
        style={{ animationDelay: '-22s' }}
      />

      {/* paper-cut hills */}
      <svg
        className="absolute inset-x-0 bottom-0 h-[24vh] w-full text-sage/25 dark:text-sage/20"
        viewBox="0 0 1440 240"
        preserveAspectRatio="none"
      >
        <path
          fill="currentColor"
          d="M0 118c92-38 170 22 268 14 98-9 140-64 246-52 106 11 150 78 262 70 112-9 168-76 286-64 118 13 196 84 378 40v112H0z"
        />
        <path
          className="text-sage/35 dark:text-sage/28"
          fill="currentColor"
          d="M0 176c126-30 208 26 330 18 122-9 178-52 300-40 122 11 190 62 318 52 128-11 254-64 492-26v60H0z"
        />
      </svg>
    </div>
  );
}
