# ADR 0370 — Gelen kutusu sorgusunun ortak şeması

Durum: Kabul edildi

## Bağlam

Gelen kutusu, kayıtlı görünümler ve export aynı koşul ve kolon sözleşmesini taşır. Sunucu geçerli sorguyu yayın alanları ve SQL tipleriyle ayrıca eşler.

## Karar

Sözleşme `@wrongform/schema/query` girişinden yayımlanır ve uygulamalara `@wrongform/builder-core/query` üzerinden açılır. Sorgu, sabit meta alanları, üst düzey `values.<anahtar>` ve repeat için `values.<anahtar>.$count` kabul eder. Mantık zarfları kesindir. En çok sekiz mantık düzeyi, 128 koşul, sekiz benzersiz sıralama ve 500 benzersiz kolon seçilir. Liste parametresi en çok 200 öğe, metin karşılaştırması en çok 4.096 karakter taşır.

Boşluk operatörleri değer almaz. Aralık iki sınır, liste en az bir basit değer alır. Eşitlik JSON ile, sıralı karşılaştırmalar sayı veya metinle ifade edilir. Sunucu daha sonra yayımlanmış alan varlığını ve operatör uygunluğunu doğrular.

## Sonuçlar

İstemci ve sunucu aynı yazım biçimini paylaşır. Karmaşık ve hatalı alan yolları SQL derlemesinden önce ayrıştırılır.
