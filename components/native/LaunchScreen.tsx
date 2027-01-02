/**
 * The one screen shown while the app is loading (Figma OB01, 64:6549): the
 * white wordmark on forest. The phone's own launch image is the same picture,
 * so the app opens on one screen. The website draws nothing here: the styles
 * in globals.css show it only inside the app.
 */
export default function LaunchScreen() {
  return (
    <div className="itutor-launch" role="status" aria-label="iTutor is loading">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/itutor-logo-on-dark.png" alt="iTutor" width={196} height={47} />
    </div>
  );
}
