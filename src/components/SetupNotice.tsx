export default function SetupNotice() {
  return (
    <main className="auth-stage">
      <section className="setup-window">
        <div className="window-titlebar">
          <span>✦ HOSHINO SETUP ✦</span>
          <span className="window-controls">— □ ×</span>
        </div>
        <div className="setup-content">
          <div className="pixel-sparkle">✦</div>
          <p className="eyebrow">YOUR LITTLE UNIVERSE</p>
          <h1>Hoshino is almost ready.</h1>
          <p className="setup-lead">
            Connect a Supabase project to turn on real account creation and email authentication.
          </p>
          <ol>
            <li>Create a Supabase project.</li>
            <li>Copy <code>.env.example</code> to <code>.env.local</code>.</li>
            <li>Add your Supabase Project URL and publishable key.</li>
            <li>Run the SQL migration included in <code>supabase/migrations</code>.</li>
          </ol>
          <p className="setup-footnote">
            The project intentionally has no sample accounts. Real profiles will appear only after people register.
          </p>
        </div>
      </section>
    </main>
  );
}
