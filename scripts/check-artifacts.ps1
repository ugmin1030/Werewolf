param([Parameter(Mandatory)][string]$Jar)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Jar))
try {
    if ($zip.Entries.FullName -match 'testsupport/|SessionMarker|SessionRestartTest|HttpSessionTestApp|CommunityTest') {
        throw 'Test code in production JAR'
    }
    if (!$zip.GetEntry('BOOT-INF/classes/static/index.html')) { throw 'Missing entry document' }
    foreach ($name in 'board.png','ring.png','wolf.png','diary.png','kkokkoma.woff2','OFL.txt') {
        $reference = (Get-FileHash -LiteralPath "$root/frontend/public/art/$name").Hash
        $vite = (Get-FileHash -LiteralPath "$root/frontend/dist/art/$name").Hash
        $stream = $zip.GetEntry("BOOT-INF/classes/static/art/$name").Open()
        try { $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) }
        finally { $stream.Dispose() }
        if ($reference -ne $hash -or $vite -ne $reference) { throw "Wrong artifact $name" }
    }
    Write-Host 'Verified React entry, four illustrations, font, OFL and test exclusions'
} finally { $zip.Dispose() }
