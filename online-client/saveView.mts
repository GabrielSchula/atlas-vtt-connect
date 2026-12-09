// online-client/saveView.mts
/**
 * Era das Cinzas (PF2e), GabrielSchula's fork: a monster's ability caught the player's character (`save-ask`), and
 * they roll its save themselves: one line per ask ("Grauladon: Sopro Tóxico · teste de Fortitude") with a button. The
 * GM's Atlas rolls it with their sheet's modifier against the DC (never told) and deals the rest; when the time runs
 * out it rolls it for them and the line goes. Text only, never markup.
 */
const SAVE_NAMES = { fortitude: 'Fortitude', reflex: 'Reflexos', will: 'Vontade' } as const;

export interface SaveAsk { askId: string; tokenId: string; ability: string; save: keyof typeof SAVE_NAMES; closed?: true }

export interface SaveViewOptions {
  panel: HTMLElement;
  /** The token's name, as the player's scene shows it. */
  nameOf(tokenId: string): string | null;
  roll(askId: string): boolean;
}

export class SaveView {
  private readonly asks = new Map<string, SaveAsk>();

  constructor(private readonly options: SaveViewOptions) {
    options.panel.hidden = true;
  }

  receive(ask: SaveAsk): void {
    if (ask.closed) this.asks.delete(ask.askId);
    else this.asks.set(ask.askId, ask);
    this.render();
  }

  private render(): void {
    const { panel } = this.options;
    const doc = panel.ownerDocument;
    panel.hidden = this.asks.size === 0;
    const rows: HTMLElement[] = [];
    for (const ask of this.asks.values()) {
      const row = doc.createElement('div');
      row.className = 'save-ask';
      const text = doc.createElement('p');
      text.className = 'strike-line';
      const who = this.options.nameOf(ask.tokenId);
      const strong = doc.createElement('strong');
      strong.textContent = ask.ability;
      text.append(strong, doc.createTextNode(` atingiu ${who ?? 'você'}: teste de ${SAVE_NAMES[ask.save]}.`));
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'strike-button';
      button.textContent = `Rolar ${SAVE_NAMES[ask.save]}`;
      button.addEventListener('click', () => {
        if (!this.options.roll(ask.askId)) return;
        this.asks.delete(ask.askId);
        this.render();
      });
      row.append(text, button);
      rows.push(row);
    }
    panel.replaceChildren(...rows);
  }
}
