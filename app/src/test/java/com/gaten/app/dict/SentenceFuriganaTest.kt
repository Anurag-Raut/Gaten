package com.gaten.app.dict

import org.junit.Assert.assertEquals
import org.junit.Test

class SentenceFuriganaTest {
    private fun entry(kanji: String, kana: String, id: Int = 1, pos: List<String> = emptyList()) =
        DictEntry(
            id = id,
            primary = kanji,
            kanji = listOf(kanji),
            kana = listOf(kana),
            glosses = listOf("gloss"),
            pos = pos,
            common = true
        )

    private fun lookupOf(vararg items: DictEntry): (String) -> List<DictEntry> {
        val byForm = HashMap<String, MutableList<DictEntry>>()
        for (item in items) {
            for (form in item.kanji + item.kana) {
                byForm.getOrPut(form) { ArrayList() }.add(item)
            }
        }
        return { term -> byForm[term] ?: emptyList() }
    }

    @Test
    fun annotatesSentenceWithOkuriganaAndInflections() {
        val lookup = lookupOf(
            entry("少女", "しょうじょ", 1),
            entry("夢", "ゆめ", 2),
            entry("見つける", "みつける", 3, listOf("Ichidan verb")),
            entry("花開く", "はなひらく", 4, listOf("Godan verb with 'ku' ending")),
            entry("珍道中", "ちんどうちゅう", 5)
        )
        val sentence = "少女が夢を見つけて花開かせるまでの珍道中。"
        val spans = SentenceFurigana.annotate(sentence, lookup)
        assertEquals(
            listOf(
                FuriganaSpan(0, 2, "しょうじょ"),
                FuriganaSpan(3, 4, "ゆめ"),
                FuriganaSpan(5, 6, "み"),
                FuriganaSpan(9, 11, "はなひら"),
                FuriganaSpan(17, 20, "ちんどうちゅう")
            ),
            spans
        )
    }

    @Test
    fun splitsMixedKanjiAndInternalKana() {
        val lookup = lookupOf(
            entry("食べ物", "たべもの", 1),
            entry("お姉さん", "おねえさん", 2)
        )
        val sentence = "お姉さんの食べ物"
        val spans = SentenceFurigana.annotate(sentence, lookup)
        assertEquals(
            listOf(
                FuriganaSpan(1, 2, "ねえ"),
                FuriganaSpan(5, 6, "た"),
                FuriganaSpan(7, 8, "もの")
            ),
            spans
        )
    }

    @Test
    fun handlesIrregularKuru() {
        val lookup = lookupOf(
            entry("来る", "くる", 1, listOf("Kuru verb - special class"))
        )
        assertEquals(listOf(FuriganaSpan(0, 1, "こ")), SentenceFurigana.annotate("来ない", lookup))
        assertEquals(listOf(FuriganaSpan(0, 1, "き")), SentenceFurigana.annotate("来て", lookup))
        assertEquals(listOf(FuriganaSpan(0, 1, "く")), SentenceFurigana.annotate("来る", lookup))
    }

    @Test
    fun foldsKatakanaReadingsToHiragana() {
        val lookup = lookupOf(
            entry("薔薇", "バラ", 1)
        )
        assertEquals(
            listOf(FuriganaSpan(0, 2, "ばら")),
            SentenceFurigana.annotate("薔薇", lookup)
        )
    }
}
