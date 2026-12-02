# ADR 0268 — Güncel revizyona bağlı taslak düzenlemeleri

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Bağlı blok güncellemesi, onayda gösterilen örnek ve taslak durumuna bağlıdır. Başka bir düzenleyici o örneği ayırabilir veya taşıyabilir.

## Karar

HTTP ve WebSocket `mode: 'exact'` taslak işlemlerini taşır. Sunucu form satırı kilitliyken `baseRev` eşitliğine ve hook sonrasında aynı op içeriğine bakar. İstemci de değişen başlıkta bu işlemi tekrar kurmaz. Ret makbuzu mevcut işlem kimliğiyle tekrar okunabilir. Yerel kullanıcı işlemi kabul edilince normal geri alma geçmişine girer.

## Sonuçlar

Güncellemeye araya giren düzenleme uygulanırsa eski onay `revision_changed` ile sonuçlanır. Kullanıcı yeni taslağı görüp yeniden onaylayabilir. Düzenleme öncesi hook veto edebilir. Normal düzenlemeler mevcut dönüşümlerini kullanır.
