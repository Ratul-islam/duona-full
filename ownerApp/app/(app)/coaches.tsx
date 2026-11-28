import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, RefreshControl, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { coachService, type CoachPlayer } from "../../src/coach/coach.service";
import { showAlert } from "../../src/ui/app/appAlert";
import { getErrorMessage } from "../../src/ui/auth/error";
import { haptics } from "../../src/ui/haptics";
import { AppText, Banner, Button, Card, ErrorState, Header, ListRow, Screen, SkeletonList, TextField } from "../../src/ui/kit";
import { useTheme } from "../../src/ui/theme/theme";

const MIN_QUERY = 3;
const SEARCH_DELAY_MS = 350;

const fullName = (p: CoachPlayer) => [p.firstName, p.lastName].filter(Boolean).join(" ") || "Player";

/**
 * Coaches: players you pick who stay connected to your boards between games. When a coach's game ends, the
 * board keeps them connected with the same route loaded, so they can run it again or load another.
 */
export default function CoachesScreen() {
  const router = useRouter();
  const { colors } = useTheme();

  const [coaches, setCoaches] = useState<CoachPlayer[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CoachPlayer[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const searchSeq = useRef(0);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      setCoaches(await coachService.list());
    } catch (e) {
      setLoadError(getErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Search as they type (after a short pause); an older answer never replaces a newer one.
  useEffect(() => {
    const q = query.trim();
    if (q.length < MIN_QUERY) {
      setResults(null);
      setSearchError(null);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const found = await coachService.search(q);
        if (seq !== searchSeq.current) return;
        setResults(found);
        setSearchError(null);
      } catch (e) {
        if (seq !== searchSeq.current) return;
        setSearchError(getErrorMessage(e));
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const add = async (player: CoachPlayer) => {
    setBusyId(player.userId);
    try {
      await coachService.add(player.userId);
      void haptics.success();
      setResults((rs) => rs?.map((r) => (r.userId === player.userId ? { ...r, isCoach: true } : r)) ?? rs);
      await load();
    } catch (e) {
      showAlert("Couldn't add the coach", getErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const confirmRemove = (player: CoachPlayer) => {
    showAlert(
      `Remove ${fullName(player)} as a coach?`,
      "From their next game on, they're disconnected when a game ends, like any other player. A game they're playing now isn't affected.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            setBusyId(player.userId);
            try {
              await coachService.remove(player.userId);
              setResults((rs) => rs?.map((r) => (r.userId === player.userId ? { ...r, isCoach: false } : r)) ?? rs);
              await load();
            } catch (e) {
              showAlert("Couldn't remove the coach", getErrorMessage(e));
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  const actionFor = (player: CoachPlayer) =>
    busyId === player.userId ? (
      <ActivityIndicator color={colors.accentText} />
    ) : player.isCoach ? (
      <Button title="Remove" size="sm" variant="secondary" onPress={() => confirmRemove(player)} accessibilityLabel={`Remove ${fullName(player)} as a coach`} />
    ) : (
      <Button title="Make coach" size="sm" icon="ribbon" onPress={() => add(player)} accessibilityLabel={`Make ${fullName(player)} a coach`} />
    );

  const q = query.trim();

  return (
    <Screen
      scroll
      header={<Header title="Coaches" onBack={() => router.back()} />}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} />}
    >
      <Card style={s.explain}>
        <AppText variant="bodyStrong">What a coach can do</AppText>
        <AppText variant="caption" tone="muted" style={s.explainText}>
          On your arenas, a coach stays connected when a game ends. The same route stays loaded, so they can start it
          again straight away or load a different one. They leave with Disconnect in the player app.
        </AppText>
      </Card>

      <AppText variant="overline" tone="muted" style={s.sectionTitle}>
        Add a coach
      </AppText>
      <TextField
        icon="search"
        placeholder="Player's name or email"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        hint={q.length > 0 && q.length < MIN_QUERY ? `Type at least ${MIN_QUERY} characters` : "Type their whole email to see it in full"}
        accessibilityLabel="Search players by name or email"
      />
      <View style={s.results}>
        {searching ? (
          <ActivityIndicator color={colors.accentText} style={s.spinner} />
        ) : searchError ? (
          <Banner message={searchError} />
        ) : results && results.length === 0 ? (
          <AppText variant="caption" tone="muted" align="center" style={s.noResults}>
            No players found for “{q}”.
          </AppText>
        ) : (
          results?.map((p) => (
            <ListRow key={p.userId} icon={p.isCoach ? "ribbon" : "person"} title={fullName(p)} subtitle={p.email} right={actionFor(p)} />
          ))
        )}
      </View>

      <AppText variant="overline" tone="muted" style={s.sectionTitle}>
        Your coaches{coaches && coaches.length ? ` (${coaches.length})` : ""}
      </AppText>
      {loadError ? (
        <ErrorState message={loadError} onRetry={load} title="Couldn't load your coaches" />
      ) : !coaches ? (
        <SkeletonList />
      ) : coaches.length === 0 ? (
        <AppText variant="caption" tone="muted" style={s.empty}>
          No coaches yet. Search for a player above and tap Make coach.
        </AppText>
      ) : (
        <View style={s.list}>
          {coaches.map((c) => (
            <ListRow key={c.userId} icon="ribbon" title={fullName(c)} subtitle={c.email} right={actionFor(c)} />
          ))}
        </View>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  explain: { marginTop: 4, marginBottom: 20 },
  explainText: { marginTop: 6 },
  sectionTitle: { marginBottom: 10 },
  results: { gap: 10, marginTop: 10, marginBottom: 24 },
  spinner: { marginVertical: 12 },
  noResults: { marginVertical: 8 },
  list: { gap: 10 },
  empty: { marginBottom: 24 },
});
