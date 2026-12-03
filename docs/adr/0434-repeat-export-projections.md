# ADR 0434 — Repeat öğelerinin dışa aktarma biçimi

Durum: Kabul edildi

## Bağlam

Tek yanıt birden fazla kardeş ve iç içe repeat grubu içerebilir. Bir öğenin hangi yanıt ve üst öğeden geldiği tabloda anlaşılabilir kalmalıdır.

## Karar

Repeat grubu yayınlar arasında düğüm kimliğiyle eşleşir. Öğeler yanıtın kendi yayınındaki anahtar zincirinden okunur. Sıra yolu 1 tabanlıdır. İç içe bir örnek `2.1` biçiminde taşınır.

`rows` kipinde her öğe ayrı satırdır. Ana yanıt hücreleri yinelenir ve aynı satırda yalnız o repeat grubunun hücreleri dolar. Repeat öğesi olmayan yanıt bir ana satır üretir. `tables` kipinde ana yanıt bir kez yazılır ve her repeat için yanıt kimliği, numara ve öğe sırasını taşıyan ek tablo oluşur.

## Sonuçlar

Kardeş grupların satır sayısı toplanır ve öğe bağlantısı korunur. Ayrı tablolar işin sabitlediği aynı yanıt seçimini sırayla akıtır. Her iki kip mevcut kolon ve hassas alan kurallarını kullanır.
