# ADR 0514 — Tasarlanmış PDF üstbilgi ve altbilgi blokları

Durum: Kabul edildi

## Bağlam

Baskı şablonunun kenar bantları belge gövdesiyle aynı biçimi kullanırken fiziksel sayfa numaraları yerleşim sonunda belirlenir.

## Karar

Bant dizileri kendi HTML şablonlarına dönüşür. Doğrudan `{{ $page }}` ve `{{ $pages }}` yer tutucuları Chromium sayaçlarıdır. Eğik çizgiyle ayrılan sayaç çifti tek bir soldan sağa parça olarak basılır. Sağdan sola yazılarda uygun Noto yazı tipleri kullanılır. Diğer ifade değerlendirmeleri belge kapsamıyla yapılır. Bant kenar boşluğu en az 18 mm'dir. Bant tanımlı fiziksel şeridi aşarsa ayrılan alanda kırpılır. Banttaki yerel görsel yalnız ana sistemden alınan en fazla 200.000 karakterlik gömülü raster veri ile gösterilir.

## Sonuçlar

Tekrar eden bantlar ve ilk sayfa anteti fiziksel sayfaya bağlıdır. Gömülü görsel çözümü Chromium'un çevrimdışı şablonlarıyla çalışır.
