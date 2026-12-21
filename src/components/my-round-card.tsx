import { useId } from "react";
import { Check } from "@/lib/icons";
import type { MyRounds } from "@/lib/my-rounds";

/** A value breaks only between its parts (「停利 2 次、／停損 1 次」), never inside one (「11.8 萬／元」 at 320px). */
const whole = (text: string) => text.replaceAll(" ", "\u00a0");

/** After a round: what went well, this round beside the one before, and one thing to try in the next. */
export function MyRoundCard({ mine }: { mine: MyRounds }) {
  const id = useId();
  const compared = mine.rows.length > 0;
  return (
    <section className="td-mine" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{compared ? "和上一局比" : "這一局的你"}</h3>
      {mine.good.length > 0 && (
        <ul className="td-mine-good">
          {mine.good.map((text) => (
            <li key={text}>
              <Check aria-hidden />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      )}
      {compared && (
        <table className="td-mine-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">項目</span>
              </th>
              <th scope="col">上一局</th>
              <th scope="col">這一局</th>
            </tr>
          </thead>
          <tbody>
            {mine.rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{whole(row.before)}</td>
                <td data-better={row.better ? "true" : undefined}>
                  {whole(row.last)}
                  {row.better && <span className="td-mine-better">進步</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="td-mine-next">
        <p className="td-mine-kicker">下一局試一件事</p>
        <p className="td-mine-todo">{mine.next.todo}</p>
        <p className="td-mine-why">這局{mine.next.why}。</p>
      </div>
      <p className="td-mine-foot">只比做法，不比賺賠。</p>
    </section>
  );
}

/** With the next round's plan: the one thing to try, and the round it comes from. */
export function MyRoundTip({ mine }: { mine: MyRounds }) {
  return (
    <section className="td-mine td-mine-tip" aria-label="這局試一件事">
      <p className="td-mine-kicker">這局試一件事</p>
      <p className="td-mine-todo">{mine.next.todo}</p>
      <p className="td-mine-why">上一局{mine.next.why}。</p>
    </section>
  );
}
