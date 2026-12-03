# ADR 0371 — Yayına bağlı yanıt filtresi

Durum: Kabul edildi

## Bağlam

Yanıtlar önceki yayımlardan gelebilir. Filtre ve sıralama, seçilen yayındaki alan sınırlarına göre sunulur ve daha eski değerler güvenle okunur.

## Karar

Sorgu alan kataloğu sabit gönderi sütunlarından ve formun üst düzey yayın alanlarından oluşur. Kesitler aynı kapsamı paylaşır ve repeat yalnız sayısını açar. Eklenti ifade tipi karşılaştırma ve sıralama türünü belirler. Eski ya da uyumsuz JSON, tipli karşılaştırmada boş kabul edilir. Sayı karşılaştırması JSON sayısını, tarih karşılaştırması geçerli ISO tarih veya zaman damgasını kullanır.

Dinamik anahtar ve değerler SQL parametresidir. JSON karşılaştırmaları metin parametresinden `jsonb` olarak ayrıştırılır. Arama karakterleri gerçek karakter olarak işlenir. Metin parametreleri PostgreSQL’in desteklediği Unicode karakterleri taşır. Listeler tam öğe üyeliğine izin verir. Sorgu iki saniyelik işlem içi SQL bütçesi, null son sıra ve kararlı kimlik eşitlik çözümü kullanır.

## Sonuçlar

Aynı katalog görünüm, liste ve export tarafından kullanılabilir. Kayıtlar önceki yayın değerlerinin tipi değiştiğinde de okunabilir.
