/** #628: tells the Admiral they operate the AEGIS Battle Sheet while no Executive Officer is seated. */
export default function AegisBattleSheetNotice() {
  return <section className="aegis-cnc-panel cic-frame" aria-labelledby="aegis-battle-sheet-title">
    <header className="aegis-cnc-panel__header"><div><p>Wolf attack // AEGIS defense</p>
      <h3 id="aegis-battle-sheet-title">AEGIS Battle Sheet</h3></div></header>
    <p className="aegis-cnc-panel__guidance">No Executive Officer is seated, so you fire the AEGIS weapons and use Command and Control.</p>
  </section>;
}
