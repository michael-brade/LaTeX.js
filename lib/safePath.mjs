import fs from 'node:fs'
import path from 'node:path'


// restrict filePath to a path under process.cwd()
export function safePath(filePath)
{
    const resolved = fs.realpathSync(filePath);
    const baseDir = fs.realpathSync(process.cwd());
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
        throw new Error(`${path.basename(process.argv[1])}: <out dir> (${resolved}) must be inside ${baseDir}`);
    }
    return resolved;
}
