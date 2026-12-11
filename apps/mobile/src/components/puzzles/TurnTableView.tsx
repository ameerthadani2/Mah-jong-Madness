import React, { useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { KIND_WIND, kindOf, legalActions, ruleExtras, seatWindKind, viewToState, type Action, type TableView, type TileId } from '@mjm/engine';
import { colors, space } from '../../theme';
import { useT } from '../../i18n';
import { useDisplayScale } from '../../display/DisplayScale';
import { ruleExtraLabel, rulesStakes } from '../../logic/rules-text';
import { SEAT_KEYS, seatRelation, tileName } from '../../logic/puzzle';
import { scaledTile, Tile } from '../Tile';
import { DiscardPool, MeldsAndFlowers } from '../TableParts';
import { discardsTile } from '../table/DiscardsSheet';
import { Button, P, Pill, Row } from '../Ui';
import { Label, partStyles } from './PuzzleParts';

/** How a move is marked once answered: the coach's choice, the player's wrong one, or nothing. */
export type TurnMark = 'good' | 'bad' | undefined;

export interface TurnTableViewProps {
  /** The seat's own view at its discard turn (a kept mistake's `view`): the player is `view.viewerSeat`. */
  view: TableView;
  /** A move chosen: a discard (a tap on a hand tile), the self-drawn win, or a kong. Only legal moves are offered. */
  onAction?: (a: Action) => void;
  /** No more moves can be chosen (once answered): tiles and buttons stop answering taps. */
  disabled?: boolean;
  /** After the answer: how to mark each move (its tile in the hand, or its button). */
  mark?: (a: Action) => TurnMark;
}

/** The order the other seats are listed in, relative to the player: right (下家), across (對家), left (上家). */
const OTHERS = [1, 2, 3] as const;

/**
 * The whole table as the player saw it at one of their discard turns, everything the hand review weighs when it grades
 * the move: every seat's sets, discards in the order they were played (the newest ringed), flowers and seat wind; the
 * dealer, the round wind and how many times the dealer has kept the deal; the tiles left in the wall; the stakes and any
 * rule that differs from the default and can change a grade; the player's own sets and discards. The player's
 * concealed hand (the tile just drawn set apart) comes first, so it sits under the question on a small phone, and the
 * table follows. A tap on a hand tile throws it; the self-drawn win and each kong have a button when the rules allow
 * them there. Once `disabled`, hand tiles are no longer buttons (a screen reader reads them as tiles). Discard rows
 * wrap to the width the view is given, so it never scrolls sideways.
 */
/** The width of a hand tile at Normal tiles: the 44 pt touch target. */
const HAND_TILE = 44;

export function TurnTableView({ view, onAction, disabled, mark }: TurnTableViewProps) {
  const { t, locale } = useT();
  const { width } = useWindowDimensions();
  const { tileScale } = useDisplayScale();
  // The width the view is given (a screen pads its content by space.lg until it is measured).
  const [boxW, setBoxW] = useState(() => Math.max(200, width - 2 * space.lg));
  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w > 0 && w !== boxW) setBoxW(w);
  };
  const { tile: pondTile, perRow } = discardsTile(boxW, tileScale);
  // Hand tiles 44 px wide (at Normal tiles), so each takes a press of at least 44 x 44: the hand wraps rather than shrink
  // (the md size, 40 px, was under it, and the web has no hitSlop).
  const handSize = scaledTile(HAND_TILE, tileScale);
  const me = view.viewerSeat;
  const state = useMemo(() => viewToState(view), [view]);
  const actions = useMemo(() => legalActions(state, me), [state, me]);
  const hu = actions.find((a) => a.type === 'hu');
  const kongs = actions.filter((a): a is Extract<Action, { type: 'kong' }> => a.type === 'kong');
  // The stakes, then each rule apart from the defaults that can change a grade: every listed extra but the score a
  // match starts from, which no move's value depends on.
  const tableLine = [rulesStakes(state.rules), ...ruleExtras(state.rules).filter((e) => e.kind !== 'startingPoints').map((e) => ruleExtraLabel(e, t))].join(' · ');
  const own = view.players[me];
  const drawn = view.lastDrawn !== undefined && (own.hand ?? []).includes(view.lastDrawn) ? view.lastDrawn : undefined;
  const hand = [...(own.hand ?? [])].filter((x) => x !== drawn).sort((a, b) => a - b);
  const act = (a: Action) => {
    if (!disabled) onAction?.(a);
  };
  const windName = (seat: number) => tileName(seatWindKind(seat, view.dealerSeat), locale);
  const latestOf = (seat: number): TileId | undefined => (view.lastDiscard && view.lastDiscard.seat === seat ? view.lastDiscard.tile : undefined);

  const seatBlock = (seat: number, rel: number) => {
    const p = view.players[seat];
    const name = rel === 0 ? t('learn.turnTable.you') : t(SEAT_KEYS[seatRelation(rel)]);
    return (
      <View key={seat} style={styles.seat} testID={`turn-seat-${rel}`}>
        <Row gap={6} style={styles.wrap}>
          <Pill size="sm" text={name} tone={rel === 0 ? 'info' : 'neutral'} icon={rel === 0 ? undefined : 'users'} />
          <Pill size="sm" text={t('puzzles.value.seatWind', { wind: windName(seat) })} />
          {seat === view.dealerSeat && <Pill size="sm" text={t('learn.turnTable.dealer')} tone="gold" />}
        </Row>
        {(p.melds.length > 0 || p.flowers.length > 0) && (
          <View style={{ gap: 2 }} testID={`turn-sets-${rel}`}>
            <Label>{t('table.discards.sets')}</Label>
            <MeldsAndFlowers player={p} size={pondTile} flowerSize={pondTile} />
          </View>
        )}
        <Label>{t('table.discards.count', { count: p.discards.length })}</Label>
        {p.discards.length > 0 ? <DiscardPool tiles={p.discards} size={pondTile} perRow={perRow} latest={latestOf(seat)} testID={`turn-discards-${rel}`} /> : <P dim style={{ fontSize: 12 }}>{t('table.discards.none')}</P>}
      </View>
    );
  };

  const handTile = (x: TileId, isDrawn: boolean) => {
    const a: Action = { type: 'discard', tile: x };
    const name = tileName(kindOf(x), locale);
    return (
      <Tile
        key={x}
        tile={x}
        size={handSize}
        onPress={disabled ? undefined : () => act(a)}
        highlight={mark?.(a)}
        accessibilityLabel={isDrawn ? t('learn.turnTable.drawnTile', { tile: name }) : name}
        accessibilityHint={disabled ? undefined : t('learn.turnTable.discardHint')}
      />
    );
  };

  const markStyle = (a: Action) => {
    const m = mark?.(a);
    return m === 'good' ? styles.good : m === 'bad' ? styles.bad : undefined;
  };

  return (
    <View style={{ gap: 8 }} onLayout={onLayout} testID="turn-table">
      <Label>{t('puzzles.claim.yourHand')}</Label>
      <View style={partStyles.hand} testID="turn-hand">
        {hand.map((x) => handTile(x, false))}
        {drawn !== undefined && <View style={styles.drawnGap}>{handTile(drawn, true)}</View>}
      </View>
      {(hu || kongs.length > 0) && (
        <Row gap={8} style={styles.wrap}>
          {hu && (
            <View style={[styles.option, markStyle(hu)]} testID="turn-option-hu">
              <Button testID="turn-hu" kind="gold" small title={t('table.claim.selfDrawWin')} accessibilityLabel={t('table.a11y.selfDrawWin')} onPress={() => act(hu)} disabled={disabled} />
            </View>
          )}
          {kongs.map((k) => {
            const title = t('learn.turnTable.kong', { tile: tileName(kindOf(k.tile), locale) });
            return (
              <View key={k.tile} style={[styles.option, markStyle(k)]} testID={`turn-option-kong-${k.tile}`}>
                <Button testID={`turn-kong-${k.tile}`} kind="premium" small title={title} onPress={() => act(k)} disabled={disabled} />
              </View>
            );
          })}
        </Row>
      )}
      <P dim style={{ fontSize: 13 }} testID="turn-rules">
        {t('learn.turnTable.rules', { rules: tableLine })}
      </P>
      <Row gap={6} style={styles.wrap}>
        <Pill size="sm" text={t('puzzles.value.roundWind', { wind: tileName(KIND_WIND + view.prevailingWind, locale) })} />
        {view.dealerStreak > 0 && <Pill size="sm" text={t('learn.turnTable.streak', { count: view.dealerStreak })} tone="gold" />}
        <Pill size="sm" text={view.drawsLeft > 0 ? t('learn.turnTable.wall', { count: view.drawsLeft }) : t('learn.turnTable.wallEmpty')} tone="info" />
      </Row>
      {OTHERS.map((rel) => seatBlock((me + rel) % 4, rel))}
      {seatBlock(me, 0)}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexWrap: 'wrap', rowGap: 4 },
  seat: { gap: 4, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.creamShelf },
  drawnGap: { marginLeft: 8 },
  option: { padding: 2, borderRadius: 16, borderWidth: 2, borderColor: 'transparent' },
  good: { borderColor: colors.cta },
  bad: { borderColor: colors.danger },
});
