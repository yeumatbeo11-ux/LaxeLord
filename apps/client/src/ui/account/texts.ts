import { namespace } from "../../i18n/i18n.js";

export const ACCOUNT_TEXTS = {
  registerTitle: "Create account",
  name: "Account name",
  password: "Password",
  repeat: "Repeat password",
  show: "Show passwords",
  register: "Create account",
  cancel: "Cancel",
  rules: "Requirements",
  met: "{0}: met",
  notMet: "{0}: not met",
  ruleName: "Name: 4 to 15 letters, digits, - or _, a letter first",
  ruleLength: "Password: 8 to 15 characters",
  ruleCharacters: "Plain letters, digits and signs, no spaces",
  ruleContainsName: "Does not contain the account name",
  ruleCommon: "Not easy to guess",
  ruleSame: "Both passwords are the same",
  sending: "Almost done...",
  nameMissing: "Enter your account name.",
  name_invalid: "This name cannot be used: 4 to 15 letters, digits, - or _, starting with a letter.",
  name_reserved: "This name is reserved. Choose another one.",
  name_taken: "This name is taken. Choose another one.",
  password_length: "The password needs 8 to 15 characters.",
  password_characters: "Use only plain letters, digits and signs in the password, no spaces.",
  password_common: "This password is too easy to guess. Choose another one.",
  password_contains_name: "The password may not contain the account name.",
  password_repeat: "The two passwords are not the same.",
  rate_limited: "Too many requests. Try again later.",
  unavailable: "The account service is not available right now. Try again later.",
  failed: "That did not work. Try again.",
  offline: "No connection to the server. Check your internet connection and try again.",
};

export type AccountText = { readonly [K in keyof typeof ACCOUNT_TEXTS]: string };

export const ACCOUNT_TEXT: AccountText = namespace("account", ACCOUNT_TEXTS).text;
