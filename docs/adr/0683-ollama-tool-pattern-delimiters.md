# ADR 0683 — Ollama araç kalıbında eğik çizgi kaçışını sadeleştir

Durum: Kabul edildi

## Bağlam

Yerel Ollama, builder araç şemasındaki eğik çizgi kaçışını desteklemediğini bildirip söz konusu dize kalıbını atladı. JSON Schema kalıp metninde bu karakter bir düzenli ifade sınırlayıcısı değildir.

## Karar

Ollama bağdaştırıcısı yalnız araç alt şemalarının `pattern` değerinde, tek sayıda ters eğik çizgiden sonra gelen `/` için bir kaçışı kaldırır. Çift sayıdaki ters eğik çizgiler ve diğer kalıp karakterleri korunur.

## Sonuçlar

İki gösterim aynı metinlerle eşleşir. Üretim sonrası asıl VLD şeması araç girdisini denetler.
