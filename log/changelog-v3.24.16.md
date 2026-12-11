
# sdlc-kit v3.24.16

## Windows test compatibility
- **`readConfinedArtifact` test runs on Windows**: when Windows refuses symlink creation (`EPERM`, no Developer Mode or elevation), the test still checks path traversal and skips only the symlink-escape case instead of failing. Other platforms are unchanged.
