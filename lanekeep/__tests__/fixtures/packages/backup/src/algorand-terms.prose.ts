// Signs the backup proof with its ed25519 auth key.
// Reads the rekey flag the old app stored.
export const authKeyScheme = 'ed25519'
// One round trip, after which the user can opt in to sync.
// Amounts are in microAlgo.
// Submits through algod.
