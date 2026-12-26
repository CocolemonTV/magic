// Turns bench/results.json into the table in README.md and the chart on the website.
//   node bench/table.js            prints the table
//   node bench/table.js --html     prints the chart and the table as HTML
import { readFileSync } from 'node:fs';
const { results, machine } = JSON.parse(readFileSync(new URL('results.json', import.meta.url)));
const names = { c: 'C', rust: 'Rust', 'rust, checked': 'Rust, checks on', go: 'Go', 'zig ReleaseFast': 'Zig', 'zig ReleaseSafe': 'Zig, safe build', magic: 'Magic' };
const programs = [...new Set(results.map(r => r.program))], ids = ['magic', 'c', 'rust', 'rust, checked', 'go', 'zig ReleaseFast', 'zig ReleaseSafe'];
const of = (p, l, key) => results.find(r => r.program === p && r.language === l)[key];
// The geometric mean of "how many times C", so that no single program decides it.
const times = (l, key) => Math.exp(programs.reduce((sum, p) => sum + Math.log(of(p, l, key) / of(p, 'c', key)), 0) / programs.length);
const seconds = (p, l) => (of(p, l, 'medianMs') / 1000).toFixed(2), all = l => `${times(l, 'medianMs').toFixed(2)}×`, memory = l => `${times(l, 'peakBytes').toFixed(2)}×`;
if (process.argv.includes('--html')) {
  const order = [...ids].sort((a, b) => times(a, 'medianMs') - times(b, 'medianMs')), most = times(order.at(-1), 'medianMs');
  const lanes = order.map(l => `    <div class="lane${l === 'magic' ? ' me' : ''}" style="--w:${(times(l, 'medianMs') / most).toFixed(3)}"><span>${names[l]}</span><i>${all(l)}</i></div>`);
  const row = (head, cell) => `      <tr><th>${head}</th>${ids.map(l => `<td${l === 'magic' ? ' class="me"' : ''}>${cell(l)}</td>`).join('')}</tr>`;
  console.log(`  <div class="race">\n    <p>Time next to C. Shorter is better.</p>\n${lanes.join('\n')}\n  </div>
  <details><summary>All ${programs.length} programs, in seconds</summary>
    <div class="scroll"><table>
      <thead><tr><th></th>${ids.map(l => `<th>${names[l]}</th>`).join('')}</tr></thead>
      <tbody>\n${programs.map(p => row(p, l => seconds(p, l))).join('\n')}\n${row('Time next to C', all)}\n${row('Memory next to C', memory)}\n      </tbody></table></div>
  </details>`);
} else {
  const line = (head, cell) => `| ${head} | ${ids.map(cell).join(' | ')} |`;
  console.log([line('Seconds', l => names[l]), `| --- |${' ---: |'.repeat(ids.length)}`, ...programs.map(p => line(p, l => seconds(p, l))), line('**Time next to C**', l => `**${all(l)}**`), line('Memory next to C', memory)].join('\n'));
  console.log(`\n${machine.cpu}, the middle one of 7 runs.`);
}
