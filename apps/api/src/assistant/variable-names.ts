/** How to tell a secret from an ordinary variable, and what each is called. */
export const SECRET_OR_PLAIN =
  'a secret is a value that gives access: a key, token, password, signing secret, a webhook address that anyone may post to, a database address with a password in it. An id, address, channel, name or setting is an ordinary variable. A name never starts with SECRET_: in the dashboard’s list of a workflow’s variables a person types SECRET_ before a name to have it encrypted, but it is not part of the name. Code reads env.SLACK_BOT_TOKEN, and the marketplace nodes look for exactly the name their field gives. Only a variable that list_workflow_variables shows with SECRET_ in its name is read with it.'

const GIVES_ACCESS =
  /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|WEBHOOK_URL|DATABASE_URL|DSN|CONNECTION_STRING)$/
const MEANT_TO_BE_SEEN = /(?:^|_)(?:PUBLIC|PUBLISHABLE)_/

/** Its name says that the value gives access: it must not be saved where people can read it. */
export function namesASecret(name: string): boolean {
  return GIVES_ACCESS.test(name) && !MEANT_TO_BE_SEEN.test(name)
}
