# generated

Empty on purpose. `nitro-ui-contract generate` writes an app's contract code here (`specs`, `swift`, `kotlin`, and
`js` when asked), and `nitro-ui prepare` runs nitrogen on it into `../nitrogen/generated`. The package ships no
contract code of its own: until the command has run, `nitro-ui prepare`, the Swift build and the Gradle build stop
with a message that names it. See the package README, "Generating".
