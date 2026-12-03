# ADR 0428 — Akışlı tablo çıktılarının SDK sözleşmesi

Durum: Kabul edildi

## Bağlam

Dışa aktarma biçimleri eklenti katkısıdır. Yazıcının başlık dilini ve biçime özgü seçenekleri, kullanıcı yetkileriyle hazırlanmış kolon ve satır akışıyla birlikte alması gerekir.

## Karar

SDK `ExportWriteInput` içinde isteğe bağlı dil ve biçim seçeneklerini tanımlar. Kolon anahtarları tekildir. `exports-core` CSV metnini RFC 4180 satır ve tırnak kurallarıyla yazar. Başta boşluk olsa da formül başlangıçlı metin apostrofla işaretlenir. İsteğe bağlı `bom` değeri Vld ile doğrulanır.

JSON, yerelleştirilmiş `columns` ve seçilen alanları taşıyan `rows` dizilerini tek belge olarak yazar. Eksik hücre null, mevcut hücre kendi JSON türündedir. Küçük kayıtlar 32.768 UTF-16 kod birimi eşiğinde birleştirilir. Eşik dolduğunda hedef yazma tamamlanana kadar satır okunmaz. Girdi hatasında hedef iptal edilir ve yazma hatası çağırana döner.

## Sonuçlar

Yazıcılar yetkili seçimle hazırlanmış bir tablo üzerinde çalışır. SQL, dosya yetkisi ve iş planı çekirdek hizmettedir. Aynı satır akışı elektronik tablo ve JSON çıktılarında kullanılabilir.

[RFC 4180](https://www.rfc-editor.org/rfc/rfc4180.html#section-2)
