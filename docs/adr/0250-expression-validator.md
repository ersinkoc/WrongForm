# ADR 0250 — WFX ile özel alan doğrulaması

Durum: Kabul edildi

## Bağlam

Form tasarımcıları standart kurallara ek olarak başka cevapların değerine göre kabul koşulu belirler. Bu kabul koşulu, doğrulamanın ne zaman çalışacağı ayarından ayrı tutulur.

## Karar

`core-validators/expr` adlı doğrulayıcı boolean sonuç bekleyen `passes` parametresini tanımlar. Parametre `validation-predicate` metadatasıyla WFX editöründe açılır. `when` ifadesi çalışmayı, `passes` ifadesi cevabın kabul edilmesini belirler. Geçersiz başvuru veya sonuç tipi kaydedilmez.

## Sonuçlar

Mevcut doğrulama işlemi, çeviriler, geçmiş ve yayın denetimi yeniden kullanılır. Katkı adı ve sürümü yayın kilidine girer.
