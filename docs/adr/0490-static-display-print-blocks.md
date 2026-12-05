# ADR 0490 — Otomatik PDF'de statik form içeriği

Durum: Kabul edildi

## Bağlam

Başlık, açıklama, vurgu ve ayırıcı öğeleri form yanıtının bağlamını taşır. PDF eklentisi özgün yayın metnini ve görünürlük kararlarını kullanmalıdır.

## Karar

Sunucu alan tanımının `displayPrint` katkısı doğrulanmış yayın özellikleri ve dil alır. Çıktısı tipli bir başlık, paragraf, vurgu kutusu veya ayırıcıdır. İstek verileri katkıya verilmez. Statik bloklar formun yayın sırası, görünürlük, pasiflik, baskı gizleme ve sihirbaz rotası kurallarını kullanır.

`core-display` paragrafın yazılmış kalın ve italik biçimlerini, satır sonlarını ve bağlantı etiketini korur. Bağlantı hedefi çıktıdan çıkarılır ve WFX ifadeleri düz yazıya yanıt değeri eklemez. İnterpolasyon ve yayın görselleri ayrı printer işidir.

## Sonuçlar

Var olan sunucu girişleri kullanılır. Tarayıcı eklenti paketi worker tarafından yürütülmez. React bloğun metnini kaçışlayarak basar.
