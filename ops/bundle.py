"""Create an ARMv7 release with no database, configuration or secrets."""
import tarfile, hashlib
from pathlib import Path

path=Path('release/bear-armv7.tar.gz')
files=[(Path('release/cabinet'),'cabinet')]
files += [(p, 'web/'+p.relative_to('web/dist').as_posix()) for p in sorted(Path('web/dist').rglob('*')) if p.is_file()]
with tarfile.open(path,mode='w:gz',compresslevel=6,format=tarfile.GNU_FORMAT) as tar:
    for file,name in files:
        assert not file.is_symlink()
        info=tarfile.TarInfo(name)
        info.mode=0o755 if name=='cabinet' else 0o644
        info.size=file.stat().st_size
        with file.open('rb') as f:
            tar.addfile(info, f)
print('ARMv7 bundle bytes:',path.stat().st_size,'SHA256:',hashlib.sha256(path.read_bytes()).hexdigest())
