# 0211 — Matris satırlarını ayrı ayrı cevapla

Durum: Kabul edildi

## Bağlam

Değerlendirme formları aynı seçenekleri birden çok soruda tekrar kullanır. Satır ve seçenek değerleri dil ve etiket değişikliklerinden bağımsızdır.

## Karar

- Alan seçeneklerinde iki yerelleştirilebilir liste bulunur. Satır ve sütun kimlikleri kendi listelerinde benzersizdir. Yapılandırılan seçim modu her satıra uygulanır.
- Önizlemede satırlar görünen etiketleriyle Radix gruplarıdır. Tekli sütunu kaldırma eylemi kullanılabilir. Dar genişlikte seçenekler sarılır veya alt alta gösterilir.
- Yalnız cevaplanan satırlar saklanır. Zorunlu alan en az bir satır cevabı ister. Sütun üyeliği ve çoklu cevapların benzersizliği ortak şemada doğrulanır.

## Sonuçlar

Matris klavye ve yardımcı teknolojiyle cevaplanabilir. Dışa aktarım hücresi kararlı satır ve sütun değerlerini JSON olarak saklar.
