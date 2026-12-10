import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { gradeKeptView, kindOf, type Action, type MoveGrade, type ReviewedMove } from '@mjm/engine';
import { useApp } from '../app-state';
import { storage, todayKey } from '../storage';
import { due, recordAnswer, type KeptMistake } from '../logic/keptMistakes';
import { reviewAction, reviewReasonParams } from '../logic/reviewText';
import { space } from '../theme';
import { TurnTableView, type TurnMark } from '../components/puzzles/TurnTableView';
import { Live } from '../components/Live';
import { Button, Card, P, Pill, Row, ScreenHeader } from '../components/Ui';
import { useT } from '../i18n';
import { GRADE_STYLE } from './ReviewScreen';

/** The grades that count as a right answer: the coach's move, one as good, or one the lessons leave to the player. */
const RIGHT: ReadonlySet<MoveGrade> = new Set(['best', 'good', 'choice']);

/** Whether two moves are the same choice: the same kind of move, and for a discard or a kong the same kind of tile. */
export function sameMove(a: Action | null | undefined, b: Action | null | undefined): boolean {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'discard' && b.type === 'discard') return kindOf(a.tile) === kindOf(b.tile);
  if (a.type === 'kong' && b.type === 'kong') return kindOf(a.tile) === kindOf(b.tile);
  return true;
}

/** How the current coach grades `a` at a kept turn; null when it cannot (a forced move, or a view it refuses). */
function regrade(k: KeptMistake, a: Action): ReviewedMove | null {
  try {
    return gradeKeptView(k.view, a);
  } catch {
    return null;
  }
}

/**
 * "Your mistakes": the player's own discard-turn moves that a hand review they opened graded a mistake or a blunder
 * (logic/keptMistakes.ts), asked again. Each position is judged by the coach as it is now, never by the grade kept with
 * it: a move the coach now accepts is taken off the list and the player is told so; a coach whose choice has changed
 * since the hand says so beside the answer. A right answer is one graded best, good or the player's call; it is
 * recorded for today, and an entry right on two different days leaves the list. Nothing here touches the puzzle
 * rating. The list lives on this phone only; a failed write keeps the screen going on the list in memory.
 */
export function MistakeDrillScreen() {
  const app = useApp();
  const { t } = useT();
  // The local day, fixed for the life of the screen, so an answer near midnight counts for the day it was asked.
  const [today] = useState(() => todayKey());
  // The whole list (null while it loads), and the entries due when the screen opened, asked in order.
  const [list, setList] = useState<readonly KeptMistake[] | null>(null);
  const listRef = useRef<readonly KeptMistake[]>([]);
  const [asked, setAsked] = useState<readonly KeptMistake[]>([]);
  const [at, setAt] = useState(0);
  useEffect(() => {
    let live = true;
    void storage.loadKeptMistakes(today).then((l) => {
      if (!live) return;
      listRef.current = l;
      setList(l);
      setAsked(due(l, today));
    });
    return () => {
      live = false;
    };
  }, [today]);

  const put = (next: readonly KeptMistake[]) => {
    if (next === listRef.current) return;
    listRef.current = next;
    setList(next);
    // Best effort: a failed write leaves the phone's list as it was, and this screen goes on with the one in memory.
    void storage.saveKeptMistakes(next);
  };
  /** Record an answer; true when the entry has now left the list. */
  const answer = (id: string, right: boolean): boolean => {
    const r = recordAnswer(listRef.current, id, right, today);
    put(r.list);
    return r.retired;
  };
  const retire = (id: string) => {
    if (listRef.current.some((k) => k.id === id)) put(listRef.current.filter((k) => k.id !== id));
  };

  const current = asked[at];
  return (
    <ScrollView contentContainerStyle={styles.wrap} testID="mistake-drill">
      <ScreenHeader title={t('learn.mistakes.title')} onBack={app.back} />
      {list === null ? null : current ? (
        <KeptQuestion key={current.id} entry={current} position={t('learn.mistakes.position', { n: at + 1, total: asked.length })} onAnswer={answer} onRetire={retire} onNext={() => setAt(at + 1)} />
      ) : (
        <Card testID="mistake-none">
          <P>{t(list.length === 0 ? 'learn.mistakes.empty' : 'learn.mistakes.noneToday')}</P>
        </Card>
      )}
      <P dim style={{ fontSize: 12, lineHeight: 16 }} testID="mistake-footnote">
        {t('learn.mistakes.footnote')}
      </P>
    </ScrollView>
  );
}

interface Answered {
  action: Action;
  graded: ReviewedMove | null;
  right: boolean;
  retired: boolean;
}

/**
 * One kept position: checked again with the current coach, then asked, then answered with the coach's reasons. The
 * position's number sits beside the question (the header is too narrow for it at 320 pt), and the answer appears
 * under the question, above the table, where the player's eye is after tapping a hand tile.
 */
function KeptQuestion({ entry, position, onAnswer, onRetire, onNext }: { entry: KeptMistake; position: string; onAnswer: (id: string, right: boolean) => boolean; onRetire: (id: string) => void; onNext: () => void }) {
  const { t, locale } = useT();
  // The player's move in that hand, graded again by the coach as it is now.
  const recheck = useMemo(() => regrade(entry, entry.actual), [entry]);
  const accepted = !recheck || RIGHT.has(recheck.grade);
  // Taken off the list as soon as it is shown (retiring an entry no longer on the list does nothing).
  useEffect(() => {
    if (accepted) onRetire(entry.id);
  }, [accepted, entry.id, onRetire]);
  const [done, setDone] = useState<Answered | null>(null);
  const describe = (a: Action | null) => {
    const m = reviewAction(a, locale);
    return t(m.key, m.params);
  };
  const played = t('learn.mistakes.inThatHand', { move: describe(entry.actual) });

  const where = (text: string) => (
    <Row style={{ flexWrap: 'wrap', rowGap: 4 }}>
      <P style={{ flex: 1 }}>{text}</P>
      <View testID="mistake-position">
        <Pill size="sm" text={position} />
      </View>
    </Row>
  );

  if (accepted) {
    return (
      <Live message={t('learn.mistakes.coachChanged')} testID="mistake-coach-changed" style={{ gap: space.sm }}>
        <Card tone="sky" style={{ gap: 6 }}>
          {where(t('learn.mistakes.coachChanged'))}
          <P dim>{played}</P>
        </Card>
        <Row>
          <Button title={t('learn.next')} onPress={onNext} testID="mistake-next" />
        </Row>
      </Live>
    );
  }

  const best = recheck.best;
  const choose = (a: Action) => {
    if (done) return;
    const graded = regrade(entry, a);
    const right = !!graded && RIGHT.has(graded.grade);
    const retired = onAnswer(entry.id, right);
    setDone({ action: a, graded, right, retired });
  };
  const mark = (a: Action): TurnMark => {
    if (!done) return undefined;
    if (sameMove(a, best)) return 'good';
    // The move chosen: by its own tile for a discard, so one copy of a pair is marked.
    if (a.type === 'discard' && done.action.type === 'discard' ? a.tile === done.action.tile : sameMove(a, done.action)) return done.right ? 'good' : 'bad';
    return undefined;
  };
  const g = done?.graded ?? null;
  const reason = g ? t(`engine.${g.reasonKey}`, reviewReasonParams(g.reasonKey, g.reasonParams, locale, t)) : '';
  const headline = done ? t(done.right ? 'learn.mistakes.right' : 'learn.mistakes.wrong') : '';
  const changed = entry.firstBest !== null && best !== null && !sameMove(entry.firstBest, best);

  return (
    <View style={{ gap: space.md }}>
      {where(t('learn.mistakes.prompt'))}
      {done && (
        <Live message={`${headline} ${reason}`} testID="mistake-answer" style={{ gap: space.sm }}>
          {changed && (
            <Card tone="sky" testID="mistake-coach-now">
              <P>{t('learn.mistakes.coachPrefersNow', { now: describe(best), then: describe(entry.firstBest) })}</P>
            </Card>
          )}
          <Card tone={done.right ? 'cream' : 'danger'} style={{ gap: 6 }}>
            <Row style={{ flexWrap: 'wrap', rowGap: 4 }}>
              {g && <Pill icon={GRADE_STYLE[g.grade].icon} text={t(`review.grade.${g.grade}`)} tone={GRADE_STYLE[g.grade].tone} />}
              <P style={{ flex: 1 }}>{headline}</P>
            </Row>
            {reason !== '' && <P testID="mistake-reason">{reason}</P>}
            <P>{t('learn.mistakes.coachMove', { move: describe(best) })}</P>
            <P dim>{played}</P>
            <P dim>{t(!done.right ? 'learn.mistakes.stays' : done.retired ? 'learn.mistakes.retired' : 'learn.mistakes.again')}</P>
          </Card>
          <Row>
            <Button title={t('learn.next')} onPress={onNext} testID="mistake-next" />
          </Row>
        </Live>
      )}
      <Card>
        <TurnTableView view={entry.view} onAction={choose} disabled={!!done} mark={done ? mark : undefined} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: space.lg, gap: space.md, flexGrow: 1 },
});
