/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

/*
 * Runs falcon_det1024_keygen and falcon_det1024_sign_compressed on a stack this
 * program owns, then looks in what the calls left behind for the private key's
 * f, g and F polynomials and for the randomness a signature was made with.
 */

#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "deterministic.h"

#define N 1024
#define STACK_SIZE (1 << 20)

static uint8_t pubkey[FALCON_DET1024_PUBKEY_SIZE];
static uint8_t privkey[FALCON_DET1024_PRIVKEY_SIZE];
static uint8_t sig[FALCON_DET1024_SIG_COMPRESSED_MAXSIZE];
static size_t sig_len;
static int result;

static void *run_keygen(void *arg) {
    shake256_context rng;
    (void)arg;
    shake256_init_prng_from_seed(&rng, "seed", 4);
    result = falcon_det1024_keygen(&rng, privkey, pubkey);
    return NULL;
}

static void *run_sign(void *arg) {
    (void)arg;
    result = falcon_det1024_sign_compressed(sig, &sig_len, privkey, "m", 1);
    return NULL;
}

/* f and g are packed at 5 bits per coefficient in a private key, F at 8. */
static const uint8_t *unpack(const uint8_t *in, int bits, int8_t *out) {
    uint32_t acc = 0;
    int held = 0;
    for (int i = 0; i < N; i++) {
        while (held < bits) {
            acc = acc << 8 | *in++;
            held += 8;
        }
        held -= bits;
        int32_t w = acc >> held & ((1 << bits) - 1);
        out[i] = (int8_t)(w >> (bits - 1) ? w - (1 << bits) : w);
    }
    return in;
}

static int holds(const uint8_t *stack, const void *secret, size_t len) {
    for (size_t i = 0; i + len <= STACK_SIZE; i++) {
        if (memcmp(stack + i, secret, len) == 0) return 1;
    }
    return 0;
}

/* The hash state signing draws from, and the first block it draws. */
static int holds_sign_rng(const uint8_t *stack) {
    shake256_context rng;
    uint8_t block[56];
    shake256_init(&rng);
    shake256_inject(&rng, (uint8_t[]){FALCON_DET1024_LOGN}, 1);
    shake256_inject(&rng, privkey, sizeof privkey);
    shake256_inject(&rng, "m", 1);
    shake256_flip(&rng);
    shake256_extract(&rng, block, sizeof block);
    return holds(stack, &rng, 64) || holds(stack, block, 32);
}

static int leaves_key(void *(*run)(void *)) {
    static int8_t secrets[3][N];
    uint8_t *stack;
    pthread_attr_t attr;
    pthread_t thread;
    if (posix_memalign((void **)&stack, 16384, STACK_SIZE) != 0) exit(2);
    memset(stack, 0xA5, STACK_SIZE);
    pthread_attr_init(&attr);
    if (pthread_attr_setstack(&attr, stack, STACK_SIZE) != 0) exit(2);
    if (pthread_create(&thread, &attr, run, NULL) != 0) exit(2);
    pthread_join(thread, NULL);
    if (result != 0) exit(3);

    const uint8_t *next = privkey + 1;
    next = unpack(next, 5, secrets[0]);
    next = unpack(next, 5, secrets[1]);
    unpack(next, 8, secrets[2]);

    int found = run == run_sign && holds_sign_rng(stack);
    for (int s = 0; s < 3; s++) {
        if (holds(stack, secrets[s], 64)) found = 1;
    }
    free(stack);
    return found;
}

int main(void) {
    printf("keygen: %s\n", leaves_key(run_keygen) ? "key left" : "clean");
    printf("sign: %s\n", leaves_key(run_sign) ? "key left" : "clean");
    return 0;
}
