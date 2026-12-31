export function DeletedScreen() {
  return (
    <main
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#040304] px-6 text-center select-none"
      role="status"
      aria-live="polite"
    >
      <h1 className="serif text-[clamp(1.75rem,5vw,3.5rem)] font-light tracking-[0.04em] text-ivory/90 text-balance">
        This Website Has Been Deleted.
      </h1>
    </main>
  );
}
