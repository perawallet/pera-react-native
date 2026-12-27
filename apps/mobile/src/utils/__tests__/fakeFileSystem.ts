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

/** The paths of every file, over which `expo-file-system` is faked. */
export const files = new Map<string, unknown>()
const folders = new Set<string>()

export const resetFiles = (): void => {
    files.clear()
    folders.clear()
}

export const Paths = { cache: 'file:///cache' }

type Part = string | { uri: string }
const join = (parts: Part[]): string =>
    parts.map(part => (typeof part === 'string' ? part : part.uri)).join('/')

class Entry {
    readonly uri: string
    constructor(...parts: Part[]) {
        this.uri = join(parts)
    }
    get name(): string {
        return this.uri.slice(this.uri.lastIndexOf('/') + 1)
    }
}

export class File extends Entry {
    static downloadFileAsync = async (
        url: string,
        file: File,
    ): Promise<File> => {
        files.set(file.uri, url)
        return file
    }
    get exists(): boolean {
        return files.has(this.uri)
    }
    get parentDirectory(): Directory {
        return new Directory(this.uri.slice(0, this.uri.lastIndexOf('/')))
    }
    create(): void {
        files.set(this.uri, '')
    }
    write(contents: unknown): void {
        files.set(this.uri, contents)
    }
    delete(): void {
        files.delete(this.uri)
    }
    async base64(): Promise<string> {
        return `base64:${String(files.get(this.uri))}`
    }
}

export class Directory extends Entry {
    get exists(): boolean {
        return this.list().length > 0 || folders.has(this.uri)
    }
    create(): void {
        folders.add(this.uri)
    }
    list(): (File | Directory)[] {
        const inside = [...files.keys(), ...folders]
            .filter(uri => uri.startsWith(`${this.uri}/`))
            .map(uri => uri.slice(this.uri.length + 1).split('/')[0])
        return [...new Set(inside)].map(name => {
            const file = new File(this, name)
            return file.exists ? file : new Directory(this, name)
        })
    }
    delete(): void {
        for (const uri of files.keys()) {
            if (uri.startsWith(`${this.uri}/`)) files.delete(uri)
        }
        for (const uri of folders) {
            if (`${uri}/`.startsWith(`${this.uri}/`)) folders.delete(uri)
        }
    }
}
