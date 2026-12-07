# ADR 0672 — Ollama araç şemasında sabit dizileri uyumlu gönder

Durum: Kabul edildi

## Bağlam

Altmış yerel builder isteğinin tamamı üretimden önce reddedildi. Ollama sabit uzunluklu dizinin `prefixItems` ve `items: false` birlikte kullanıldığında `items` anahtarını öncelikli okuyor.

## Karar

Ollama bağdaştırıcısı yalnız asgari ve azami uzunluğu önek öğe sayısına eşit olan dizilerde yanlış okunan `items: false` anahtarını taşıma şemasından çıkarır. Sıralı öğeler, uzunluk sınırları ve diğer araç şemaları korunur. Yürüyüş yalnız alt şema anahtarlarını izler. `const`, `enum`, `default` ve `examples` içindeki örnek değerler olduğu gibi taşınır. Sunucunun doğrulaması aynı VLD şemasını kullanır.

## Sonuçlar

Yerel model sabit alan yollarını kendi araç ayrıştırıcısında okuyabilir. Asıl model kalitesi yeniden ölçülür. Kaynak: [llama.cpp JSON Schema ayrıştırıcısı](https://github.com/ggml-org/llama.cpp/blob/master/common/json-schema.cpp).
