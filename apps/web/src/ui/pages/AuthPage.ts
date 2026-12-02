import { Command, Component, Router, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { productName } from "@lineupkeep/brand/product";
import { Effect, Layer, Schedule, Schema, Stream } from "effect";

import { AppApi } from "#ui/api/AppApi.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import { IntroPanel } from "#ui/brand-ui/IntroPanel.ts";
import { SignInMethodsQuery } from "#ui/queries/SessionQueries.ts";
import { SessionTag } from "#ui/queries/tags.ts";
import { AppRoute } from "#ui/routes.ts";
import { AuthClient, AuthEndpointFailure } from "#ui/session/authClient.ts";
import { ExternalNavigation } from "#ui/session/externalNavigation.ts";
import { signInDestinations } from "#ui/session/signInRecovery.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { Heading } from "#ui/shared-ui/Heading.ts";
import { ArrowUpRightIcon, GoogleGIcon } from "#ui/shared-ui/icons.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { Spread } from "#ui/shared-ui/Spread.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextField } from "#ui/shared-ui/TextField.ts";

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const codeShape = /^\d{6}$/;
const resendDelaySeconds = 30;

function emailProblem(email: string): "missing" | "malformed" | undefined {
  const value = email.trim();
  if (value.length === 0) {
    return "missing";
  }
  return emailShape.test(value) ? undefined : "malformed";
}

function codeDigits(value: string): string {
  return value.replaceAll(/\D/g, "").slice(0, 6);
}

function isCompleteCode(code: string): boolean {
  return codeShape.test(code);
}

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function describeWait(retryAfterSeconds: number | undefined): string {
  if (retryAfterSeconds === undefined || retryAfterSeconds <= 60) {
    return "a minute";
  }
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `${minutes} minutes`;
}

const SignInFailureReasonSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("code_invalid") }),
  Schema.Struct({ type: Schema.Literal("code_expired") }),
  Schema.Struct({ type: Schema.Literal("code_attempts_exhausted") }),
  Schema.Struct({ type: Schema.Literal("email_rejected") }),
  Schema.Struct({ type: Schema.Literal("email_not_deliverable") }),
  Schema.Struct({ type: Schema.Literal("email_unavailable") }),
  Schema.Struct({
    type: Schema.Literal("rate_limited"),
    retryAfterSeconds: Schema.optional(Schema.Number),
  }),
  Schema.Struct({ type: Schema.Literal("rejected") }),
]);

type SignInFailureReason = typeof SignInFailureReasonSchema.Type;

const knownReasons: Readonly<Record<string, SignInFailureReason>> = {
  INVALID_OTP: { type: "code_invalid" },
  OTP_EXPIRED: { type: "code_expired" },
  TOO_MANY_ATTEMPTS: { type: "code_attempts_exhausted" },
  INVALID_EMAIL: { type: "email_rejected" },
  EMAIL_REJECTED: { type: "email_rejected" },
  EMAIL_RECIPIENT_NOT_ALLOWED: { type: "email_not_deliverable" },
  EMAIL_UNAVAILABLE: { type: "email_unavailable" },
};

function reasonFor(error: AuthEndpointFailure | Error): SignInFailureReason | undefined {
  if (!(error instanceof AuthEndpointFailure)) {
    return undefined;
  }
  if (error.status === 429) {
    const seconds = Number(error.retryAfter);
    return {
      type: "rate_limited",
      ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: seconds } : {}),
    };
  }
  const known = error.code === undefined ? undefined : knownReasons[error.code];
  if (known !== undefined) {
    return known;
  }
  return error.status < 500 ? { type: "rejected" } : undefined;
}

const SendCodeOutcome = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Sent") }),
  Schema.Struct({
    _tag: Schema.Literal("Failed"),
    reason: Schema.optional(SignInFailureReasonSchema),
  }),
]);

class SendEmailOtpCommand extends Command.Service<SendEmailOtpCommand>()(
  "auth/SendEmailOtpCommand",
  {
    args: { email: Schema.String },
    success: SendCodeOutcome,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) =>
        ({ email }) =>
          auth.sendEmailOtp(email).pipe(
            Effect.as({ _tag: "Sent" as const }),
            Effect.catch((error) => {
              const reason = reasonFor(error);
              return Effect.succeed({
                _tag: "Failed" as const,
                ...(reason === undefined ? {} : { reason }),
              });
            }),
          ),
    ),
  );
}

const VerifyCodeOutcome = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Redirecting") }),
  Schema.Struct({ _tag: Schema.Literal("SignedIn") }),
  Schema.Struct({ _tag: Schema.Literal("Rejected"), reason: SignInFailureReasonSchema }),
  Schema.Struct({ _tag: Schema.Literal("Unconfirmed") }),
]);

class SignInEmailOtpCommand extends Command.Service<SignInEmailOtpCommand>()(
  "auth/SignInEmailOtpCommand",
  {
    args: { email: Schema.String, code: Schema.String },
    success: VerifyCodeOutcome,
    error: Schema.Never,
    invalidates: () => [SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) =>
        ({ email, code }) =>
          auth.signInEmailOtp({ email, code }).pipe(
            Effect.map((outcome) =>
              outcome === "redirecting"
                ? ({ _tag: "Redirecting" as const } as const)
                : ({ _tag: "SignedIn" as const } as const),
            ),
            Effect.catch((error) => {
              const reason = reasonFor(error);
              return Effect.succeed(
                reason === undefined
                  ? ({ _tag: "Unconfirmed" as const } as const)
                  : ({ _tag: "Rejected" as const, reason } as const),
              );
            }),
          ),
    ),
  );
}

const GoogleStartOutcome = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Started") }),
  Schema.Struct({
    _tag: Schema.Literal("Failed"),
    reason: Schema.optional(SignInFailureReasonSchema),
  }),
]);

class SignInGoogleCommand extends Command.Service<SignInGoogleCommand>()(
  "auth/SignInGoogleCommand",
  {
    args: { returnTo: Schema.String, errorReturnTo: Schema.String },
    success: GoogleStartOutcome,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) =>
        ({ returnTo, errorReturnTo }) =>
          auth.signInGoogle({ returnTo, errorReturnTo }).pipe(
            Effect.as({ _tag: "Started" as const }),
            Effect.catch((error) => {
              const reason = reasonFor(error);
              return Effect.succeed({
                _tag: "Failed" as const,
                ...(reason === undefined ? {} : { reason }),
              });
            }),
          ),
    ),
  );
}

const SessionCheckOutcome = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("SignedIn") }),
  Schema.Struct({ _tag: Schema.Literal("NotSignedIn") }),
  Schema.Struct({ _tag: Schema.Literal("Unconfirmed") }),
]);

class CheckSessionCommand extends Command.Service<CheckSessionCommand>()(
  "auth/CheckSessionCommand",
  {
    args: {},
    success: SessionCheckOutcome,
    error: Schema.Never,
    invalidates: () => [SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) => () =>
        api.readSession().pipe(
          Effect.map((session) =>
            session.status === "authenticated"
              ? ({ _tag: "SignedIn" as const } as const)
              : ({ _tag: "NotSignedIn" as const } as const),
          ),
          Effect.catch(() => Effect.succeed({ _tag: "Unconfirmed" as const })),
        ),
    ),
  );
}

class NavigateExternalCommand extends Command.Service<NavigateExternalCommand>()(
  "auth/NavigateExternalCommand",
  {
    args: { url: Schema.String },
    success: Schema.Void,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      ExternalNavigation,
      (navigation) =>
        ({ url }) =>
          navigation.assign(url),
    ),
  );
}

class FocusEmailInputCommand extends Command.Service<FocusEmailInputCommand>()(
  "auth/FocusEmailInputCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(() =>
      Effect.sync(() => {
        if (typeof document !== "undefined" && typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            const input = document.querySelector('input[name="email"]');
            if (input instanceof HTMLElement) {
              input.focus();
            }
          });
        }
      }),
    ),
  );
}

const EmailOutcomeSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("returnedFromGoogle"), error: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("sendFailed"),
    reason: Schema.optional(SignInFailureReasonSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("googleFailed"),
    reason: Schema.optional(SignInFailureReasonSchema),
  }),
]);

const CodeOutcomeSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("resent") }),
  Schema.Struct({
    type: Schema.Literal("sendFailed"),
    reason: Schema.optional(SignInFailureReasonSchema),
  }),
  Schema.Struct({ type: Schema.Literal("notSignedIn") }),
  Schema.Struct({ type: Schema.Literal("unconfirmed") }),
]);

const AuthPhaseSchema = Schema.Literals([
  "email",
  "sendingCode",
  "startingGoogle",
  "code",
  "resendingCode",
  "verifying",
  "checkingSession",
  "signedIn",
]);

const AuthModel = Schema.Struct({
  phase: AuthPhaseSchema,
  email: Schema.String,
  sentTo: Schema.String,
  code: Schema.String,
  showEmailProblem: Schema.Boolean,
  showCodeProblem: Schema.Boolean,
  emailOutcome: Schema.optional(EmailOutcomeSchema),
  codeRejection: Schema.optional(SignInFailureReasonSchema),
  codeOutcome: Schema.optional(CodeOutcomeSchema),
  resendSeconds: Schema.Number,
});

const AuthMessage = UiSchema.TaggedEnum({
  EmailChanged: { value: Schema.String },
  SubmitEmail: {},
  EmailCodeSent: {},
  EmailSendFailed: { reason: Schema.optional(SignInFailureReasonSchema) },
  ContinueWithGoogle: {},
  GoogleFailed: { reason: Schema.optional(SignInFailureReasonSchema) },
  CodeChanged: { value: Schema.String },
  SubmitCode: {},
  CodeRejected: { reason: SignInFailureReasonSchema },
  CodeUnconfirmed: {},
  CodeAccepted: {},
  ResendCode: {},
  ResendSucceeded: {},
  ResendFailed: { reason: Schema.optional(SignInFailureReasonSchema) },
  CheckSession: {},
  SessionNotSignedIn: {},
  UseDifferentEmail: {},
  ResendTick: {},
});

const ResendCountdownSubscription = Subscription.make(
  "AuthResendCountdown",
  Stream.fromSchedule(Schedule.spaced("1 second")).pipe(Stream.as(AuthMessage.ResendTick())),
);

function sendFailureFeedback<M>(reason: SignInFailureReason | undefined): ActionFeedbackState<M> {
  switch (reason?.type) {
    case undefined:
      return {
        type: "attention",
        message:
          "We couldn't confirm the code was sent. Try again; a new code replaces the old one.",
      };
    case "rate_limited":
      return {
        type: "attention",
        message: `Too many codes were requested. Try again in ${describeWait(reason.retryAfterSeconds)}.`,
      };
    case "email_rejected":
      return {
        type: "attention",
        message: "We can't send a code to that address. Check it and try again.",
      };
    case "email_not_deliverable":
      return {
        type: "attention",
        message: "Sign-in email cannot reach that address yet. Try a different address.",
      };
    case "email_unavailable":
      return {
        type: "attention",
        message: "We couldn't send the code just now. Try again in a moment.",
      };
    case "code_invalid":
    case "code_expired":
    case "code_attempts_exhausted":
    case "rejected":
      return { type: "attention", message: "We couldn't send a code. Try again." };
  }
}

function codeRejectionMessage(reason: SignInFailureReason): string {
  switch (reason.type) {
    case "code_invalid":
      return `That code isn't right. Check the latest email from ${productName} and try again.`;
    case "code_expired":
      return "That code has expired. Send a new code.";
    case "code_attempts_exhausted":
      return "Too many incorrect attempts. Send a new code.";
    case "rate_limited":
      return `Too many attempts. Try again in ${describeWait(reason.retryAfterSeconds)}.`;
    case "email_rejected":
    case "email_not_deliverable":
    case "email_unavailable":
    case "rejected":
      return "We couldn't sign you in with that code. Send a new code.";
  }
}

function parseReturnRoute(returnTo: string): AppRoute | undefined {
  const parsed = AppRoute.parse(returnTo);
  if (parsed._tag === "None" || parsed.value._tag === "NotFound") {
    return undefined;
  }
  return parsed.value;
}

const AuthPageBase = Html.component({
  name: "AuthPage",
  props: Schema.Struct({
    rawQuery: Schema.optional(Schema.String),
    redirect: Schema.optional(Schema.String),
    googleError: Schema.optional(Schema.String),
  }),
  model: AuthModel,
  message: AuthMessage,
  queries: {
    methods: {
      query: SignInMethodsQuery,
      args: () => ({}),
    },
  },
}).make({
  init: ({ props }) => ({
    phase: "email",
    email: "",
    sentTo: "",
    code: "",
    showEmailProblem: false,
    showCodeProblem: false,
    ...(props.googleError === undefined
      ? {}
      : { emailOutcome: { type: "returnedFromGoogle" as const, error: props.googleError } }),
    resendSeconds: 0,
  }),
  subscriptions: ({ model }) => (model.resendSeconds > 0 ? [ResendCountdownSubscription] : []),
  update: ($, message) => {
    const destinations = signInDestinations($.props.rawQuery ?? "", $.props.redirect);

    return AuthMessage.match(message, {
      EmailChanged: ({ value }) =>
        $.model.phase === "email" ? $.evolve({ email: value }) : $.model,
      SubmitEmail: () => {
        if ($.model.phase !== "email") {
          return $.model;
        }
        if (emailProblem($.model.email) !== undefined) {
          return $.evolve({ showEmailProblem: true });
        }
        const trimmed = $.model.email.trim();
        return $.evolve({
          phase: "sendingCode",
          emailOutcome: undefined,
        }).run(
          SendEmailOtpCommand.make({ email: trimmed }).pipe(
            Command.map((outcome) =>
              outcome._tag === "Sent"
                ? AuthMessage.EmailCodeSent()
                : AuthMessage.EmailSendFailed(
                    outcome.reason === undefined ? {} : { reason: outcome.reason },
                  ),
            ),
          ),
        );
      },
      EmailCodeSent: () =>
        $.evolve({
          phase: "code",
          sentTo: $.model.email.trim(),
          code: "",
          showCodeProblem: false,
          codeRejection: undefined,
          codeOutcome: undefined,
          resendSeconds: resendDelaySeconds,
        }),
      EmailSendFailed: ({ reason }) =>
        $.evolve({
          phase: "email",
          emailOutcome: {
            type: "sendFailed",
            ...(reason === undefined ? {} : { reason }),
          },
        }),
      ContinueWithGoogle: () => {
        if ($.model.phase !== "email") {
          return $.model;
        }
        return $.evolve({ phase: "startingGoogle", emailOutcome: undefined }).run(
          SignInGoogleCommand.make({
            returnTo: destinations.returnTo,
            errorReturnTo: destinations.errorReturnTo,
          }).pipe(
            Command.map((outcome) =>
              outcome._tag === "Started"
                ? Component.noop
                : AuthMessage.GoogleFailed(
                    outcome.reason === undefined ? {} : { reason: outcome.reason },
                  ),
            ),
          ),
        );
      },
      GoogleFailed: ({ reason }) =>
        $.evolve({
          phase: "email",
          emailOutcome: {
            type: "googleFailed",
            ...(reason === undefined ? {} : { reason }),
          },
        }),
      CodeChanged: ({ value }) =>
        $.model.phase === "code"
          ? $.evolve({ code: codeDigits(value), codeRejection: undefined })
          : $.model,
      SubmitCode: () => {
        if ($.model.phase !== "code") {
          return $.model;
        }
        if (!isCompleteCode($.model.code)) {
          return $.evolve({ showCodeProblem: true });
        }
        return $.evolve({
          phase: "verifying",
          codeRejection: undefined,
          codeOutcome: undefined,
        }).run(
          SignInEmailOtpCommand.make({ email: $.model.sentTo, code: $.model.code }).pipe(
            Command.map((outcome) => {
              switch (outcome._tag) {
                case "Redirecting":
                  return Component.noop;
                case "SignedIn":
                  return AuthMessage.CodeAccepted();
                case "Rejected":
                  return AuthMessage.CodeRejected({ reason: outcome.reason });
                case "Unconfirmed":
                  return AuthMessage.CodeUnconfirmed();
              }
            }),
          ),
        );
      },
      CodeRejected: ({ reason }) => $.evolve({ phase: "code", codeRejection: reason }),
      CodeUnconfirmed: () => $.evolve({ phase: "code", codeOutcome: { type: "unconfirmed" } }),
      CodeAccepted: () => {
        const target = parseReturnRoute(destinations.returnTo);
        if (target !== undefined) {
          return $.evolve({ phase: "signedIn" }).run(
            Router.replace(AppRoute, target).pipe(Command.asNoop),
          );
        }
        return $.evolve({ phase: "signedIn" }).run(
          NavigateExternalCommand.make({ url: destinations.returnTo }).pipe(Command.asNoop),
        );
      },
      ResendCode: () => {
        if ($.model.phase !== "code" || $.model.resendSeconds > 0) {
          return $.model;
        }
        return $.evolve({ phase: "resendingCode", codeOutcome: undefined }).run(
          SendEmailOtpCommand.make({ email: $.model.sentTo }).pipe(
            Command.map((outcome) =>
              outcome._tag === "Sent"
                ? AuthMessage.ResendSucceeded()
                : AuthMessage.ResendFailed(
                    outcome.reason === undefined ? {} : { reason: outcome.reason },
                  ),
            ),
          ),
        );
      },
      ResendSucceeded: () =>
        $.evolve({
          phase: "code",
          code: "",
          showCodeProblem: false,
          codeRejection: undefined,
          codeOutcome: { type: "resent" },
          resendSeconds: resendDelaySeconds,
        }),
      ResendFailed: ({ reason }) =>
        $.evolve({
          phase: "code",
          codeOutcome: {
            type: "sendFailed",
            ...(reason === undefined ? {} : { reason }),
          },
        }),
      CheckSession: () => {
        if ($.model.phase !== "code") {
          return $.model;
        }
        return $.evolve({ phase: "checkingSession" }).run(
          CheckSessionCommand.make({}).pipe(
            Command.map((outcome) => {
              switch (outcome._tag) {
                case "SignedIn":
                  return AuthMessage.CodeAccepted();
                case "NotSignedIn":
                  return AuthMessage.SessionNotSignedIn();
                case "Unconfirmed":
                  return AuthMessage.CodeUnconfirmed();
              }
            }),
          ),
        );
      },
      SessionNotSignedIn: () => $.evolve({ phase: "code", codeOutcome: { type: "notSignedIn" } }),
      UseDifferentEmail: () =>
        $.model.phase === "code"
          ? $.evolve({ phase: "email", emailOutcome: undefined }).run(
              FocusEmailInputCommand.make({}).pipe(Command.asNoop),
            )
          : $.model,
      ResendTick: () =>
        $.model.resendSeconds > 0
          ? $.evolve({ resendSeconds: $.model.resendSeconds - 1 })
          : $.model,
    });
  },
  view: (h, model) => {
    const step =
      model.phase === "email" || model.phase === "sendingCode" || model.phase === "startingGoogle"
        ? "email"
        : "code";
    const isBusy = model.phase !== "email" && model.phase !== "code";
    const offersGoogle = h.queries.methods._tag === "Success" && h.queries.methods.value.google;

    const emailError = (() => {
      if (!model.showEmailProblem) {
        return undefined;
      }
      switch (emailProblem(model.email)) {
        case "missing":
          return "Enter your email address.";
        case "malformed":
          return "Enter an email address like name@example.com.";
        case undefined:
          return undefined;
      }
    })();

    const emailFeedback = ((): ActionFeedbackState<typeof AuthMessage.Type> | undefined => {
      const outcome = model.emailOutcome;
      if (outcome === undefined) {
        return undefined;
      }
      switch (outcome.type) {
        case "returnedFromGoogle":
          return {
            type: "attention",
            message:
              outcome.error === "access_denied"
                ? "Google sign-in was cancelled. Try again, or get a code by email."
                : "We couldn't sign you in with Google. Try again, or get a code by email.",
          };
        case "sendFailed":
          return sendFailureFeedback(outcome.reason);
        case "googleFailed":
          return {
            type: "attention",
            message:
              outcome.reason?.type === "rate_limited"
                ? `Too many sign-in attempts. Try again in ${describeWait(outcome.reason.retryAfterSeconds)}.`
                : "We couldn't open Google sign-in. Try again, or get a code by email.",
          };
      }
    })();

    const codeError = (() => {
      if (model.codeRejection !== undefined) {
        return codeRejectionMessage(model.codeRejection);
      }
      return model.showCodeProblem && !isCompleteCode(model.code)
        ? "Enter the 6-digit code from the email."
        : undefined;
    })();

    const codeFeedback = ((): ActionFeedbackState<typeof AuthMessage.Type> | undefined => {
      const outcome = model.codeOutcome;
      if (outcome === undefined) {
        return undefined;
      }
      switch (outcome.type) {
        case "resent":
          return {
            type: "success",
            message: "A new code is on its way. Earlier codes no longer work.",
          };
        case "sendFailed":
          return sendFailureFeedback(outcome.reason);
        case "notSignedIn":
          return {
            type: "attention",
            message: "You're not signed in yet. Enter the code again, or send a new one.",
          };
        case "unconfirmed":
          return {
            type: "attention",
            message: "We couldn't confirm sign-in.",
            recovery: {
              label: "Check again",
              onPress: AuthMessage.CheckSession(),
            },
          };
      }
    })();

    const resendLabel =
      model.resendSeconds > 0
        ? `Resend code in ${formatCountdown(model.resendSeconds)}`
        : "Resend code";

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Auth({
          search: {
            ...(h.props.redirect === undefined ? {} : { redirect: h.props.redirect }),
            ...(h.props.googleError === undefined ? {} : { error: h.props.googleError }),
          },
        }),
        hideFooter: true,
      },
      slots: {
        body: Spread(h, {
          variant: "form",
          start: IntroPanel(h, {
            cue: "For football and hockey fantasy leagues.",
            title: Heading(h, {
              level: 1,
              type: "section-title",
              children: "Sign in to Lineupgrade.",
            }),
            children: Text(h, {
              type: "body",
              tone: "muted",
              children: "We will email you a six-digit code, so there is no password to remember.",
            }),
          }),
          end:
            step === "email"
              ? Stack(h, {
                  gap: "xl",
                  children: [
                    Stack(h, {
                      gap: "md",
                      children: [
                        SectionTitle(h, { id: "sign-in-email-title", children: "Sign in" }),
                        Text(h, {
                          tone: "muted",
                          children: "The first sign-in creates your account.",
                        }),
                      ],
                    }),
                    Stack(h, {
                      gap: "lg",
                      children: [
                        offersGoogle &&
                          Stack(h, {
                            gap: "lg",
                            children: [
                              Button(h, {
                                variant: "google",
                                disabled: isBusy,
                                state: model.phase === "startingGoogle" ? "working" : "idle",
                                onPress: AuthMessage.ContinueWithGoogle(),
                                children: [GoogleGIcon(h), "Continue with Google"],
                              }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: "Or get a code by email.",
                              }),
                            ],
                          }),
                        Stack(h, {
                          gap: "none",
                          children: [
                            Form(h, {
                              key: "email-form",
                              gap: "lg",
                              novalidate: true,
                              onSubmit: AuthMessage.SubmitEmail(),
                              children: [
                                TextField(h, {
                                  key: "email",
                                  name: "email",
                                  autocomplete: "email",
                                  disabled: isBusy,
                                  error: emailError,
                                  label: "Email",
                                  type: "email",
                                  value: model.email,
                                  onUpdate: ({ value }) => AuthMessage.EmailChanged({ value }),
                                }),
                                Button(h, {
                                  state: model.phase === "sendingCode" ? "working" : "idle",
                                  type: "submit",
                                  children: [
                                    "Email me a code",
                                    ArrowUpRightIcon(h, { size: "md" }),
                                  ],
                                }),
                              ],
                            }),
                            ActionFeedback(h, { feedback: emailFeedback }),
                          ],
                        }),
                      ],
                    }),
                  ],
                })
              : Stack(h, {
                  gap: "xl",
                  children: [
                    Stack(h, {
                      gap: "md",
                      children: [
                        SectionTitle(h, {
                          id: "sign-in-code-title",
                          children: "Check your email.",
                        }),
                        Text(h, {
                          tone: "muted",
                          children: `We sent a 6-digit code to ${model.sentTo}; it expires in 10 minutes.`,
                        }),
                      ],
                    }),
                    Stack(h, {
                      gap: "none",
                      children: [
                        Form(h, {
                          key: "code-form",
                          gap: "lg",
                          novalidate: true,
                          onSubmit: AuthMessage.SubmitCode(),
                          children: [
                            TextField(h, {
                              key: "code",
                              name: "code",
                              autocomplete: "one-time-code",
                              disabled: isBusy,
                              error: codeError,
                              inputmode: "numeric",
                              label: "Code",
                              value: model.code,
                              weight: "strong",
                              onUpdate: ({ value }) => AuthMessage.CodeChanged({ value }),
                            }),
                            Button(h, {
                              state: model.phase === "verifying" ? "working" : "idle",
                              type: "submit",
                              children: ["Sign in", ArrowUpRightIcon(h, { size: "md" })],
                            }),
                          ],
                        }),
                        Stack(h, {
                          align: "start",
                          gap: "none",
                          children: [
                            ActionFeedback(h, {
                              feedback: codeFeedback,
                              recoveryDisabled: isBusy,
                            }),
                            Button(h, {
                              variant: "quiet",
                              disabled: isBusy || model.resendSeconds > 0,
                              state: model.phase === "resendingCode" ? "working" : "idle",
                              onPress: AuthMessage.ResendCode(),
                              children: resendLabel,
                            }),
                            Button(h, {
                              variant: "quiet",
                              disabled: isBusy,
                              onPress: AuthMessage.UseDifferentEmail(),
                              children: "Use a different email",
                            }),
                          ],
                        }),
                      ],
                    }),
                  ],
                }),
        }),
      },
    });
  },
});

export const AuthPage = AuthPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      SignInMethodsQuery.layer,
      SendEmailOtpCommand.layer,
      SignInEmailOtpCommand.layer,
      SignInGoogleCommand.layer,
      CheckSessionCommand.layer,
      NavigateExternalCommand.layer,
      FocusEmailInputCommand.layer,
    ),
  ),
);
