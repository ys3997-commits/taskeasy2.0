type PasswordCredentialConstructor = new (form: HTMLFormElement) => Credential;

/** Ask the browser to remember this username and password. */
export function offerToSavePassword(username: string, password: string) {
  const credentials = navigator.credentials;
  const PasswordCredential = (
    window as Window & { PasswordCredential?: PasswordCredentialConstructor }
  ).PasswordCredential;
  if (!credentials?.store || !PasswordCredential || !username || !password) {
    return Promise.resolve();
  }

  const form = document.createElement("form");
  const user = document.createElement("input");
  user.name = "username";
  user.autocomplete = "username";
  user.value = username;
  const pass = document.createElement("input");
  pass.name = "password";
  pass.type = "password";
  pass.autocomplete = "current-password";
  pass.value = password;
  form.append(user, pass);
  form.hidden = true;
  document.body.append(form);

  try {
    const credential = new PasswordCredential(form);
    form.remove();
    return credentials.store(credential).catch(() => undefined);
  } catch {
    form.remove();
    return Promise.resolve();
  }
}
