# ADR 0525 — PDF yer tutucuları ve örnek yanıt önizlemesi

Durum: Kabul edildi

## Bağlam

Belge tasarımcısında yanıt numarası ve form verileri elle WFX yazmadan bağlanabilmeli. Form editöründe kaydedilen örnek yanıtlar baskı tasarımında da kullanılabilmeli.

## Karar

Metin bloğu, imleç konumuna geçerli WFX yer tutucusu ekler. Seçici geçerli satırın basılabilir alanlarını, gönderim bilgilerini ve sayfa bantlarındaki fiziksel sayaçları sunar. Tasarımcı, form editörünün kullanıcı, kuruluş ve form kapsamındaki tarayıcı senaryolarını okur. Seçilen örnek ve belge dili mevcut PDF önizleme ucuna aktarılır.

## Sonuçlar

Senaryo ve dil seçimi şablon sürümüne yazılmaz. Belge içeriği seçilen dilde düzenlenip aynı dilde, mevcut renderer ile önizlenir.
