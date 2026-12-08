# ADR 0785 — Kayıtlı webhook ile akış adımı

Durum: Kabul edildi

## Bağlam

Bir akış, kuruluşta yönetilen bir webhook hedefine tamamlanma sinyali gönderebilmelidir.

## Karar

İlk sunucu dilimi, formu kapsayan etkin kayıtlı webhook hedefine kaynak yanıt kimliğini yollar. Yayın ve gönderim sırasında yayın sahibinin webhook yönetimi ve yanıt okuma yetkisi aranır. Gönderim ayrı kalıcı işte mevcut imzalı webhook taşımasını, kayıtlı secret ve değişmeyen teslim kimliğiyle kullanır.

## Sonuçlar

Kayıt değişirse, yetki kalkarsa veya etkin adım kapanırsa eski gönderim geçerli sayılmaz. Yanıt değerleri seçimi ayrı dilimde gelir. Uzak alıcı, süreç kesintilerinde aynı teslim kimliğini kullanarak tekrarı ayırabilir.
