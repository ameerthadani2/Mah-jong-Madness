import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { kindOf, reviewHand, seatViewsAt, type HandReview, type LoggedAction, type MatchSnapshot, type MoveGrade, type ReviewedMove, type RuleSet } from '@mjm/engine';
import { addFromReview, keepable } from '../logic/keptMistakes';
import { storage, todayKey } from '../storage';
import { reviewAction, reviewReasonParams } from '../logic/reviewText';
import { useApp } from '../app-state';
import { localReviewAllowance, needsServer, serverReviewAllowance, type ReviewAllowance } from '../logic/reviewMeter';
import { trustedNow } from '../monetisation/store';
import { usePuzzleServer } from '../components/puzzles/usePuzzleServer';
import { nextFreeRushText } from '../logic/rush';
import { rollingAccuracy } from '../logic/accuracy';
import { colors, fonts, space } from '../theme';
import { Tile } from '../components/Tile';
import { Button, Card, H1, P, Pill, Row, ScreenHeader, SectionLabel, StrokeText } from '../components/Ui';
import { Icon, type IconName } from '../components/Icons';
import { useT } from '../i18n';

/** How each grade looks; its label is `review.grade.<grade>`. */
export const GRADE_STYLE: Record<MoveGrade, { tone: 'ok' | 'gold' | 'neutral' | 'danger'; icon?: IconName }> = {
  best: { tone: 'ok', icon: 'star' },
  good: { tone: 'ok', icon: 'check' },
  // A move the lessons leave to the player's judgement, where the coach plays otherwise: neither praised nor faulted.
  choice: { tone: 'neutral' },
  inaccuracy: { tone: 'gold' },
  mistake: { tone: 'danger' },
  blunder: { tone: 'danger' },
};

export function ReviewScreen() {
  const app = useApp();
  const { t } = useT();
  const session = app.session;
  // Freeze the hand being reviewed at mount so an intermission ending mid-review cannot swap it.
  const [frozen] = useState(() => ({
    audit: session?.client.state.lastAudit ?? null,
    snapshot: session?.client.handSnapshot() ?? null,
    seat: session?.client.state.seat ?? 0,
    rules: session?.client.state.rules ?? null,
  }));
  const { audit, snapshot, seat, rules } = frozen;
  const key = audit ? `${audit.matchId}:${audit.handNumber}` : null;
  const alreadyReviewed = !!key && app.progress.reviewedHands.includes(key);
  // Free tier: one full review of a new hand a UTC day (re-opening a reviewed hand is always free). With a
  // session the server counts it for the account and the app follows its answer; offline this phone counts it.
  const { server } = usePuzzleServer();
  const [ask] = useState(() => needsServer(app.wallet, alreadyReviewed, server, key));
  const [allowance, setAllowance] = useState<ReviewAllowance | null>(() => (ask ? null : localReviewAllowance(app.wallet, alreadyReviewed).allowance));
  useEffect(() => {
    let live = true;
    const opened = ask && server && key ? serverReviewAllowance(server, key, app.wallet) : Promise.resolve(localReviewAllowance(app.wallet, alreadyReviewed));
    void opened.then((r) => {
      if (!live) return;
      if (r.wallet !== app.wallet) app.setWallet(r.wallet);
      setAllowance(r.allowance);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const review = useMemo(() => {
    if (!allowance?.ok) return null;
    if (!audit || !snapshot || !rules) return null;
    try {
      return reviewHand(snapshot, audit.seed, rules, audit.log, seat);
    } catch {
      return null;
    }
  }, [allowance?.ok, audit, snapshot, rules, seat]);

  useEffect(() => {
    if (!review || !audit) return;
    const key = `${audit.matchId}:${audit.handNumber}`;
    app.setProgress((p) => (p.reviewedHands.includes(key) ? p : { ...p, reviewedHands: [...p.reviewedHands.slice(-199), key], reviewAccuracies: [...p.reviewAccuracies.slice(-19), review.accuracy] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review?.accuracy]);

  // Keep the player's own discard-turn mistakes of this hand, to be asked again later. Only a review that exists is
  // read, so only a hand the allowance let the player open is kept. Every value read is frozen at mount.
  useEffect(() => {
    if (!review || !audit || !snapshot || !rules) return;
    void keepMistakes(review, { matchId: audit.matchId, hand: audit.handNumber, seed: audit.seed, log: audit.log, snapshot, rules, seat });
  }, [review, audit, snapshot, rules, seat]);

  if (!allowance) {
    return (
      <View style={styles.center} testID="review-checking">
        <P dim>{t('review.checking')}</P>
      </View>
    );
  }
  if (!allowance.ok) {
    const next = nextFreeRushText(new Date(trustedNow(app.wallet)));
    return (
      <View style={styles.center} testID="review-used">
        <H1 style={{ fontSize: 26 }}>{t('review.dailyUsedTitle')}</H1>
        <P style={{ textAlign: 'center', maxWidth: 420 }}>{t('review.dailyUsedText')}</P>
        <P dim style={{ textAlign: 'center', maxWidth: 420 }}>
          {t(next.key === 'puzzles.rush.nextFreeToday' ? 'review.nextFreeToday' : 'review.nextFreeTomorrow', next.params)}
        </P>
        <Row>
          <Button title={t('review.seePlans')} onPress={() => app.go({ name: 'shop', focus: 'fourwinds' })} />
          <Button kind="ghost" title={t('review.back')} onPress={app.back} />
        </Row>
      </View>
    );
  }
  if (!review) {
    return (
      <View style={styles.center}>
        <Card style={{ alignItems: 'center' }}>
          <Icon name="magnifier" size={40} />
          <P>{t('review.nothing')}</P>
          <Button title={t('review.back')} onPress={app.back} />
        </Card>
      </View>
    );
  }
  const mistakes = review.moves.filter((m) => m.grade !== 'best' && m.grade !== 'good');
  const rolling = rollingAccuracy(app.progress.reviewAccuracies);
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <ScreenHeader title={t('review.title')} onBack={app.back} />
      <Card style={{ alignItems: 'center' }}>
        <View style={styles.accuracyBadge}>
          <StrokeText style={styles.accuracy} strokeWidth={3} drop={3}>
            {`${review.accuracy}%`}
          </StrokeText>
        </View>
        <P dim>{t('review.accuracyOver', { n: review.moves.length })}</P>
        {rolling !== null && (
          <P dim style={{ fontSize: 12 }}>
            {t('review.rolling', { count: app.progress.reviewAccuracies.length, pct: rolling })}
          </P>
        )}
        <Row style={{ flexWrap: 'wrap', justifyContent: 'center', rowGap: 6 }}>
          {(Object.keys(GRADE_STYLE) as MoveGrade[]).map((g) => (
            <Pill key={g} icon={GRADE_STYLE[g].icon} text={t('review.gradeCount', { label: t(`review.grade.${g}`), n: review.counts[g] })} tone={review.counts[g] ? GRADE_STYLE[g].tone : 'neutral'} />
          ))}
        </Row>
      </Card>
      <SectionLabel>{t(mistakes.length ? 'review.keyMoments' : 'review.clean')}</SectionLabel>
      {mistakes.map((m) => (
        <MoveCard key={m.n} move={m} />
      ))}
      {mistakes.length > 0 && <SectionLabel>{t('review.allDecisions')}</SectionLabel>}
      {review.moves
        .filter((m) => m.grade === 'best' || m.grade === 'good')
        .map((m) => (
          <MoveCard key={m.n} move={m} compact />
        ))}
    </ScrollView>
  );
}

/**
 * Add the keepable moves of a reviewed hand, each with the seat's view just before it, to the kept mistakes on this
 * phone (logic/keptMistakes.ts), dated today. Best-effort: a move already kept is not added again, nothing is written
 * when nothing is new, and a failure to read, replay or write leaves the list as it was and the review as it is.
 */
async function keepMistakes(
  review: HandReview,
  hand: { matchId: string; hand: number; seed: string; log: readonly LoggedAction[]; snapshot: MatchSnapshot; rules: RuleSet; seat: number },
): Promise<void> {
  try {
    const moves = review.moves.filter(keepable);
    if (moves.length === 0) return;
    const today = todayKey();
    const views = new Map(seatViewsAt(hand.snapshot, hand.seed, hand.rules, hand.log, hand.seat, moves.map((m) => m.n)).map((p) => [p.n, p.view]));
    const candidates = moves.flatMap((move) => {
      const view = views.get(move.n);
      return view ? [{ move, view }] : [];
    });
    const list = await storage.loadKeptMistakes(today);
    const next = addFromReview(list, { matchId: hand.matchId, hand: hand.hand, seat: hand.seat, keptOn: today }, candidates);
    if (next !== list) await storage.saveKeptMistakes(next);
  } catch {
    // Kept mistakes are an extra: the review stands without them.
  }
}

function MoveCard({ move, compact }: { move: ReviewedMove; compact?: boolean }) {
  const { t, locale } = useT();
  const g = GRADE_STYLE[move.grade];
  const label = t(`review.grade.${move.grade}`);
  // Tiles are named in the reader's language, as the puzzles name them (src/logic/reviewText.ts).
  const describe = (a: ReviewedMove['actual'] | null) => {
    const m = reviewAction(a, locale);
    return t(m.key, m.params);
  };
  return (
    <Card style={{ gap: 6 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Row>
          <Pill icon={g.icon} text={label} tone={g.tone} />
          <P dim style={{ fontSize: 12 }}>
            {t('review.moveMeta', { n: move.n + 1, phase: t(move.phase === 'claim' ? 'review.onDiscard' : 'review.yourTurn') })}
          </P>
        </Row>
        <P style={{ fontSize: 13 }}>
          {t('review.you', { move: describe(move.actual) })}
          {move.best && move.grade !== 'best' ? t('review.best', { move: describe(move.best) }) : ''}
        </P>
      </Row>
      {!compact && (
        <>
          <View style={styles.hand}>
            {move.hand.map((t, i) => (
              <Tile key={`${t}-${i}`} tile={t} size="sm" highlight={move.highlightBest === kindOf(t) ? 'good' : move.highlightActual === kindOf(t) ? 'bad' : undefined} />
            ))}
          </View>
          <P style={{ fontSize: 13 }}>{t(`engine.${move.reasonKey}`, reviewReasonParams(move.reasonKey, move.reasonParams, locale, t))}</P>
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: space.lg, gap: space.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  accuracy: { fontSize: 52, fontFamily: fonts.display },
  accuracyBadge: { backgroundColor: colors.cta, borderWidth: 3, borderColor: colors.ink, borderRadius: 24, paddingHorizontal: 22, paddingVertical: 2, borderBottomWidth: 8 },
  hand: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
});
