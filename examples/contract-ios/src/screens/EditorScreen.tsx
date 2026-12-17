import { useState, type ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { useProvide } from 'nitro-ui-brownfield-contract'
import { BackHandler } from '../contracts/generated/back-handler.contract.generated'
import { Button } from '../components/Button'
import { Fallback } from '../components/Fallback'
import { Line } from '../components/Line'
import { report } from '../journal'

/**
 * A draft with unsaved changes answers the host's back button: the first back discards the draft and keeps the
 * screen; the state change is on screen, and `unsaved` is already false on the host, when `handleBack` returns.
 */
export function EditorScreen(): ReactElement {
  return (
    <Fallback name="EditorScreen">
      <Editor />
    </Fallback>
  )
}

function Editor(): ReactElement {
  const [draft, setDraft] = useState('Two lattes, one croissant')
  const unsaved = draft.length > 0

  useProvide(
    BackHandler,
    {
      handleBack() {
        setDraft('')
        report('back STEP draft discarded inside handleBack')
        return true
      },
      unsaved,
    },
    { enabled: unsaved },
  )

  return (
    <View layout={{ flex: 1, padding: 16 }} style={{ background: '#fefce8' }}>
      <Text fontSize={20} fontWeight="bold">Editor</Text>
      <Line text={`draft: ${unsaved ? draft : '(discarded)'}`} />
      <Line text={`unsaved: ${unsaved}`} />
      <Button title="Write a draft" onPress={() => setDraft('One espresso')} />
    </View>
  )
}
