# ADR 0608 — Düzenlenen form kuralını WFX ağacından açıkla

Durum: Kabul edildi

## Bağlam

Form düzenleyicinin görsel ve ifade sekmeleri aynı WFX kuralını değiştiriyor. Bir kural önerisinin açıklaması da kaydedilecek ifadeden türetilmeli.

## Karar

Engine, `explain-text` girişinde görsel kural gramerine karşılık gelen AST düğümlerini `tr` ve `en` olarak açıklar. Düz referanslar yalnız formun kök kapsamındaki alanlarla eşlenir. Etiketler kuralın hangi alanı kullandığını gösterir ve çakışan etiketlerin yanında veri anahtarı görünür. Açıklama, geçerli taslağa göre yerel olarak güncellenir. Çeviri bulunmazsa form etiketi ve anahtar sırası uygulanır.

## Sonuçlar

Özet için model veya ağ isteği gerekmez. Eklenti işlevleri ve formüller açıklanamadığında ifade sekmesi kısa durum metni gösterir. İfade analizi ve kayıt doğrulaması mevcut akışta devam eder. Ayrı giriş respondent runtime boyutunu korur.
