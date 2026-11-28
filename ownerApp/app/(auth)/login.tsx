import { AuthScaffold, Banner, Button, TextField, TextLink } from "@/src/ui/kit";
import { useAuthScreenLogic } from "@/hooks/auth/useAuthScreenLogic";

/** Email first: a known email asks for the password, an unknown one opens sign-up. */
export default function LoginScreen() {
  const { state, actions, textAssets, router } = useAuthScreenLogic();
  const { mode } = state;

  return (
    <AuthScaffold
      title={textAssets.title}
      subtitle={textAssets.subtitle}
      showLegal
      footer={
        mode === "email" ? null : (
          <>
            {mode === "login" ? (
              <TextLink
                title="Forgot password?"
                onPress={() => router.push({ pathname: "/(auth)/forgot-password", params: { email: state.email.trim() } })}
              />
            ) : null}
            <TextLink title="Use a different email" onPress={actions.useDifferentEmail} tone="muted" />
          </>
        )
      }
    >
      {state.info ? <Banner tone="success" message={state.info} /> : null}
      {state.err ? <Banner tone="danger" message={state.err} /> : null}

      {mode === "register" ? (
        <TextField
          label="Your name"
          placeholder="Olive Owner"
          value={state.name}
          onChangeText={(text) => {
            actions.setName(text);
            actions.resetMessages();
          }}
          autoComplete="name"
          textContentType="name"
        />
      ) : null}

      <TextField
        label="Email"
        icon="mail"
        placeholder="you@example.com"
        autoCapitalize="none"
        keyboardType="email-address"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        editable={mode === "email"}
        value={state.email}
        onChangeText={(text) => {
          actions.setEmail(text);
          actions.resetMessages();
        }}
        returnKeyType={mode === "email" ? "go" : "next"}
        onSubmitEditing={mode === "email" ? actions.onPrimaryPress : undefined}
      />

      {mode !== "email" ? (
        <TextField
          label="Password"
          icon="lock-closed"
          placeholder={mode === "register" ? "At least 8 characters" : "Your password"}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          textContentType={mode === "register" ? "newPassword" : "password"}
          value={state.password}
          onChangeText={(text) => {
            actions.setPassword(text);
            actions.resetMessages();
          }}
          returnKeyType="go"
          onSubmitEditing={actions.onPrimaryPress}
        />
      ) : null}

      <Button
        title={textAssets.buttonTitle}
        onPress={actions.onPrimaryPress}
        loading={state.loading}
        disabled={state.googleLoading}
      />

      {mode === "email" ? (
        <Button
          title="Continue with Google"
          icon="logo-google"
          variant="secondary"
          onPress={actions.onGoogle}
          loading={state.googleLoading}
          disabled={state.loading}
          style={{ marginTop: 12 }}
        />
      ) : null}
    </AuthScaffold>
  );
}
